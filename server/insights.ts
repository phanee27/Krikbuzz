import type { Delivery, LiveBall, Score } from '../shared/cricket.ts'
import type { Summary } from '../shared/insights.ts'
import type { Database } from './db/database.ts'
import type { Publish } from './simulator.ts'
import { createModel, type Generate } from './model.ts'

// A ball only tells us the outcome and participants. Constrain both halves of
// the sentence so no model can invent shot direction, pace, milestones or totals.
export function commentaryChoices({ batter, bowler, outcome }: Delivery) {
  switch (outcome) {
    case 'W':
      return {
        lead: ['Wicket!', 'OUT!', 'The stumps are hit!'],
        finish: [
          `${bowler} gets through to the stumps.`,
          `${bowler} bowls ${batter}.`,
          `${batter} is out, bowled.`,
        ],
      }
    case 'Wd':
    case 'Nb': {
      const call = outcome === 'Wd' ? 'Wide' : 'No-ball'
      return {
        lead: [`${call} from ${bowler}.`, `${call}!`],
        finish: [
          'An extra for the batting side.',
          'One extra, no legal ball taken.',
          'One more on the board.',
        ],
      }
    }
    case '0':
      return {
        lead: [`${bowler} keeps it tight.`, 'Dot ball.', 'No run.'],
        finish: [
          `${batter} cannot add to the score.`,
          `${batter} gets nothing from that one.`,
          `${bowler} keeps ${batter} quiet.`,
        ],
      }
    case '4':
      return {
        lead: ['FOUR!', 'Four runs!', 'To the boundary!'],
        finish: [
          `${batter} finds the rope.`,
          `${bowler} concedes a boundary.`,
          `${batter} gets it away off ${bowler}.`,
        ],
      }
    case '6':
      return {
        lead: ['SIX!', 'Over the rope!', 'A maximum!'],
        finish: [
          `${batter} clears the boundary.`,
          `${batter} hits ${bowler} for six.`,
          `${bowler} concedes six.`,
        ],
      }
    default: {
      const runs =
        outcome === '1' ? 'a single' : outcome === '2' ? 'two' : outcome === '3' ? 'three' : 'five'
      return {
        lead: [`${batter} takes`, `${batter} picks up`, `${batter} collects`],
        finish: [`${runs} off ${bowler}.`, `${runs} from that delivery.`, `${runs} here.`],
      }
    }
  }
}

export function summaryChoices(s: Score) {
  const batting = s.batters.filter((b) => b.balls).sort((a, b) => b.runs - a.runs)
  const bowling = s.bowlers
    .filter((b) => b.balls || b.runs)
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
  const topBat = batting[0]
  const topBowl = bowling[0]
  const figures = `${topBowl.wickets}/${topBowl.runs}`
  return {
    batting: !topBat
      ? ['The chase ended before a legal ball was bowled.']
      : [
          `${topBat.name} scored ${topBat.runs} off ${topBat.balls}.`,
          `${topBat.name} led the batting with ${topBat.runs} runs.`,
        ],
    bowling: [
      `${topBowl.name} finished with ${figures} in ${topBowl.overs} overs.`,
      `${topBowl.name} returned figures of ${figures}.`,
    ],
    outcome: s.result
      ? [s.result + '.', `Match result — ${s.result}.`]
      : [`Australia need ${s.runs + 1} to win.`, `Australia will chase a target of ${s.runs + 1}.`],
  }
}

export async function inningsSummary(score: Score, generate: Generate): Promise<Summary> {
  const choices = summaryChoices(score)
  const picks = await generate(
    'Compose three short highlights of a cricket innings using the supplied batting, bowling and outcome facts. Prefer specific figures.',
    JSON.stringify(choices),
    choices,
    0.2,
  ).catch(() => null)
  return {
    innings: score.innings,
    team: score.team,
    score: `${score.runs}/${score.wickets} (${score.overs} ov)`,
    highlights: Object.entries(choices).map(([key, options]) => picks?.[key] ?? options[0]),
    ai: !!picks,
  }
}

export function withInsights(db: Database, broadcast: Publish, generate = createModel()) {
  const jobs = new Set<Promise<void>>()
  const waiting: (() => Promise<void>)[] = []
  // Limit in-flight model requests even when an admin simulates a burst.
  function schedule(run: () => Promise<void>) {
    if (jobs.size >= 8) {
      waiting.push(run)
      return
    }
    const job = run()
    jobs.add(job)
    void job
      .catch(() => console.error('Could not save match insight'))
      .finally(() => {
        jobs.delete(job)
        const next = waiting.shift()
        if (next) schedule(next)
      })
  }

  async function comment(ball: LiveBall) {
    const { matchId, seq, over, ball: number, batter, bowler, outcome } = ball
    const words = await generate(
      'Write one lively cricket commentary line using the lead and finish fields. Avoid repeating names and phrases. Use only the supplied delivery.',
      JSON.stringify({ over, ball: number, batter, bowler, outcome }),
      commentaryChoices(ball),
      0.85,
    ).catch(() => null)
    if (!words) return
    const commentary = words.lead + ' ' + words.finish
    await db.query('UPDATE balls SET commentary=$3 WHERE match_id=$1 AND seq=$2', [
      matchId,
      seq,
      commentary,
    ])
    broadcast({ type: 'commentary', matchId, seq, commentary })
  }

  async function summarize({ matchId, score }: LiveBall) {
    const summary = await inningsSummary(score, generate)
    await db.query(
      `INSERT INTO innings_summaries (match_id,innings,summary) VALUES ($1,$2,$3)
      ON CONFLICT (match_id,innings) DO UPDATE SET summary=EXCLUDED.summary`,
      [matchId, score.innings, JSON.stringify(summary)],
    )
    broadcast({ type: 'summary', matchId, summary })
  }

  const publish: Publish = (event) => {
    broadcast(event)
    if (event.type !== 'ball') return
    schedule(() => comment(event))
    if (event.score.finished) schedule(() => summarize(event))
  }
  return {
    publish,
    async drain() {
      while (jobs.size) await Promise.allSettled(jobs)
    },
  }
}
