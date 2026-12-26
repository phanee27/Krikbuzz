import { deliveryFacts, type Delivery, type LiveBall, type Score } from '../shared/cricket.ts'
import type { Summary } from '../shared/insights.ts'
import type { Database } from './db/database.ts'
import type { Publish } from './simulator.ts'
import { createModel, type Generate } from './model.ts'
import { type Facts, clean, grounded } from './grounding.ts'

// Validate the model's own words against the recorded outcome.
function checkLine(draft: string, ball: Delivery) {
  const text = clean(draft, ball.batter + ' ' + ball.bowler, 180)
  const { outcome } = ball
  if (
    /\b(caught|lbw|run.out|stumped|bouncer|yorker|mph|km|cover|drive|sweep|flick|pull|lofted|midwicket|fine leg|crowd|stadium|stands|partnership|overs?|innings|target|hundred|fifty|century|hat.trick|again|consecutive|india|australia)\b/i.test(
      text,
    )
  )
    throw Error('Unrecorded delivery detail')
  if (
    /\b(close match|victory|won|win|lost|match total|speed|miles|kmh|kmph|first innings|last ball|free hit)\b/i.test(
      text,
    )
  )
    throw Error('Unverified match detail')
  const claims: [string, RegExp][] = [
    ['W', /\b(wicket|out|bowled him|bowls out|dismissed|stumps)\b/i],
    ['Wd', /\bwide\b/i],
    ['Nb', /\bno[ -]?ball\b/i],
    ['0', /\b(dot|no runs?|scoreless|nothing|zero)\b/i],
    ['1', /\b(single|one)\b/i],
    ['2', /\b(two|couple|double|brace)\b/i],
    ['3', /\bthree\b/i],
    ['4', /\bfour\b/i],
    ['5', /\bfive\b/i],
    ['6', /\b(six|maximum)\b/i],
  ]
  const extra = outcome === 'Wd' || outcome === 'Nb'
  if (extra && /\b(batter|batsman|scored|scores|hits|hit|runs? off)\b/i.test(text))
    throw Error('Unrecorded extra detail')
  const claimsText = text.replace(/\b(this|that) one\b/gi, '')
  const claimed = claims.filter(([, pattern]) => pattern.test(claimsText)).map(([value]) => value)
  claimed.push(...(text.match(/\d+/g) ?? []))
  if (outcome === 'W' && /\bbowl(?:s|ed)\b/i.test(text)) claimed.push('W')
  if (outcome === '4' && /\bboundary\b/i.test(text)) claimed.push('4')
  if (
    !claimed.includes(outcome) ||
    claimed.some((v) => v !== outcome && !(extra && v === '1')) ||
    /\b(seven|eight|nine|ten|dozen|eleven|twelve|\w+teen|twenty|thirty|forty|sixty|seventy|eighty|ninety|thousand)\b/i.test(
      text,
    ) ||
    (outcome !== '4' && outcome !== '6' && /\b(boundary|rope)\b/i.test(text))
  )
    throw Error('Outcome mismatch')
  return text
}

export async function generateCommentary(ball: Delivery, generate: Generate) {
  const { batter, bowler, outcome } = ball
  const input =
    outcome === 'W'
      ? { bowler, wicket: 'bowled', batterOut: batter }
      : outcome === 'Wd' || outcome === 'Nb'
        ? { bowler, extra: outcome === 'Wd' ? 'wide' : 'no-ball' }
        : outcome === '0'
          ? { batter, result: 'dot ball' }
          : { batter, runsOnThisBall: deliveryFacts(outcome).runs }
  const instructions =
    'Write original live cricket commentary in a single short sentence. Use the player name and exact outcome. Only describe this delivery. No shot, direction, speed or totals.' +
    (!('runsOnThisBall' in input) ? ' No numbers.' : '')
  return generate(instructions, JSON.stringify(input), { commentary: null }, 0.5, (draft) => {
    const commentary = checkLine(draft.commentary, ball)
    const person = 'bowler' in input ? bowler : batter
    if (!commentary.toLowerCase().includes(person.split(' ').at(-1)!.toLowerCase()))
      throw Error('Missing player')
    return { commentary }
  })
}

export async function inningsSummary(score: Score, generate: Generate): Promise<Summary | null> {
  const batters = score.batters.filter((b) => b.balls).sort((a, b) => b.runs - a.runs)
  const bowlers = score.bowlers
    .filter((b) => b.balls || b.runs)
    .sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)
  const best = batters[0]
  const bowler = bowlers[0]
  const batting: Facts = best
    ? { batter: best.name, runs: best.runs, balls: best.balls }
    : { noLegalBalls: true }
  const bowling = {
    bowler: bowler.name,
    figures: bowler.wickets + '/' + bowler.runs,
  }
  const outcome: Facts = !score.result
    ? { chasingTeam: 'Australia', target: score.runs + 1 }
    : score.result === 'Match tied'
      ? { result: 'tie' }
      : {
          winner: score.result.split(' ')[0],
          margin: score.result.match(/\d+/)![0],
          unit: score.result.split(' ').at(-1)!,
        }
  const result = await generate(
    'Write three short original cricket recap sentences as JSON, one per field. Include batting leader and runs, bowling leader and exact wickets/runs figures, then the upcoming target or completed result. Copy numeric values exactly as digits. No speculation, no shot details. ' +
      (score.result
        ? 'This match is complete.'
        : 'Only the first innings is complete. The chase has not started. The target is for Australia to win. No result yet.'),
    JSON.stringify({ batting, bowling, outcome }),
    { batting: null, bowling: null, outcome: null },
    0.25,
    (draft) => {
      if (best && !draft.batting.includes(best.name.split(' ').at(-1)!))
        throw Error('Missing batter')
      if (!draft.bowling.includes(bowler.name.split(' ').at(-1)!)) throw Error('Missing bowler')
      if (/\b(?:overs?|balls?)\b/i.test(draft.bowling)) throw Error('Unverified bowling workload')
      if (
        !score.result &&
        (/\b(won|victory|lost|beat|fell|short|failed|chased|defeated|winning|secured|reached)\b/i.test(
          draft.outcome,
        ) ||
          !/target|chase|need|require/i.test(draft.outcome))
      )
        throw Error('Premature result')
      if (
        outcome.winner &&
        (!draft.outcome.includes(String(outcome.winner)) ||
          !draft.outcome.includes(String(outcome.unit)) ||
          /lost|defeat by/i.test(draft.outcome))
      )
        throw Error('Missing result')
      if (outcome.result === 'tie' && !/\btied?\b/i.test(draft.outcome)) throw Error('Missing tie')
      return {
        batting: grounded(draft.batting, batting, best ? ['runs'] : []),
        bowling: grounded(draft.bowling, bowling, ['figures']),
        outcome: grounded(
          draft.outcome,
          outcome,
          !score.result ? ['target'] : score.result === 'Match tied' ? [] : ['margin'],
        ),
      }
    },
  ).catch(() => null)
  if (!result) return null
  return {
    innings: score.innings,
    team: score.team,
    score: `${score.runs}/${score.wickets} (${score.overs} ov)`,
    highlights: [result.batting, result.bowling, result.outcome],
    ai: true,
    provider: result.provider,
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
    const { matchId, seq } = ball
    const result = await generateCommentary(ball, generate).catch(() => null)
    if (!result) return
    const { commentary, provider } = result
    await db.query(
      'UPDATE balls SET commentary=$3, commentary_provider=$4 WHERE match_id=$1 AND seq=$2',
      [matchId, seq, commentary, provider],
    )
    broadcast({ type: 'commentary', matchId, seq, commentary, provider })
  }

  async function summarize({ matchId, score }: LiveBall) {
    const summary = await inningsSummary(score, generate)
    if (!summary) return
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
