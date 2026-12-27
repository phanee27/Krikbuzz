import { deliveryFacts, type Delivery, type LiveBall, type Score } from '../shared/cricket.ts'
import type { Summary, Provider } from '../shared/insights.ts'
import type { Database } from './db/database.ts'
import type { Publish } from './simulator.ts'
import { createModel, type Generate } from './model.ts'
import { type Facts, clean, grounded } from './grounding.ts'

// Validate the model's own words against the recorded outcome.
function checkLine(draft: string, ball: Delivery) {
  const text = clean(draft, ball.batter + ' ' + ball.bowler, 180)
  const { outcome } = ball
  // The feed records outcomes, never shot technique or comparisons to prior balls.
  if (
    /\b(another|back.to.back|once more|defen[cs]\w*|defend\w*|pads? up|padded|block\w*|nudg\w*|punch\w*|driv\w*|drove|sweep\w*|swept|flick\w*|pull\w*|loft\w*|glanc\w*|cut[s]?|edg\w*|smash\w*|rocket\w*|miss\w*|leaves|left alone)\b/i.test(
      text,
    )
  )
    throw Error('Unrecorded batting detail')
  if (
    /\b(caught|lbw|run.out|stumped|bouncer|yorker|mph|km|cover|midwicket|fine leg|crowd|stadium|stands|partnership|overs?|innings|target|hundred|fifty|century|hat.trick|again|consecutive|india|australia)\b/i.test(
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
  const person = extra || outcome === 'W' ? ball.bowler : ball.batter
  if (!text.toLowerCase().includes(person.split(' ').at(-1)!.toLowerCase()))
    throw Error('Missing player')
  return text
}

function eventFacts(ball: Delivery) {
  const { batter, bowler, outcome } = ball
  return outcome === 'W'
    ? { bowler, wicket: 'bowled', batterOut: batter }
    : outcome === 'Wd' || outcome === 'Nb'
      ? { bowler, extra: outcome === 'Wd' ? 'wide' : 'no-ball' }
      : outcome === '0'
        ? { batter, result: 'dot ball' }
        : { batter, runsOnThisBall: deliveryFacts(outcome).runs }
}

const instructions =
  'Write original live cricket commentary in a single short sentence. Use the player name and exact outcome. Report only the scoring outcome of this ball. How it was played is unknown. Never imply shot technique, defence, direction, speed, totals or earlier events.'

export async function generateCommentary(ball: Delivery, generate: Generate, localOnly = false) {
  const input = eventFacts(ball)
  return generate(
    instructions + (!('runsOnThisBall' in input) ? ' No numbers.' : ''),
    JSON.stringify(input),
    { commentary: null },
    0.5,
    (draft) => ({ commentary: checkLine(draft.commentary, ball) }),
    localOnly ? 'local' : 'normal',
  )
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

type PendingBall = Delivery & Pick<LiveBall, 'seq' | 'matchId'>

export function withInsights(
  db: Database,
  broadcast: Publish,
  generate = createModel(),
  hasViewers: (matchId: string) => boolean = () => true,
) {
  const jobs = new Set<Promise<void>>()
  const waiting: (() => Promise<void>)[] = []
  const group: PendingBall[] = []
  const recentIdle: LiveBall[] = []
  let flushTimer: NodeJS.Timeout | undefined
  let nextBackfill = 0
  const deferredRecaps = new Map<string, LiveBall>()
  const capacity = (matchId: string) => generate.batchSize?.(hasViewers(matchId)) ?? 1

  function schedule(run: () => Promise<void>) {
    if (jobs.size >= 8) {
      // Overflow deliveries remain eligible for recovery from PostgreSQL.
      if (waiting.length < 32) waiting.push(run)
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

  async function save({ matchId, seq }: PendingBall, commentary: string, provider: Provider) {
    const rows = await db.query(
      `UPDATE balls SET commentary=$3, commentary_provider=$4, commentary_due_at=NULL
       WHERE match_id=$1 AND seq=$2 AND commentary_provider IS NULL RETURNING seq`,
      [matchId, seq, commentary, provider],
    )
    if (rows.length) broadcast({ type: 'commentary', matchId, seq, commentary, provider })
  }

  // A safety stop is final. Transient failures leave the due date in place.
  async function blocked({ matchId, seq }: PendingBall) {
    await db.query('UPDATE balls SET commentary_due_at=NULL WHERE match_id=$1 AND seq=$2', [
      matchId,
      seq,
    ])
  }

  async function comment(ball: PendingBall, localOnly = false) {
    const result = await generateCommentary(ball, generate, localOnly).catch(() => undefined)
    if (result === null) return blocked(ball)
    if (result) await save(ball, result.commentary, result.provider)
  }

  function submit(balls: PendingBall[]) {
    if (!balls.length) return
    const size = capacity(balls[0].matchId)
    if (!size) return
    if (balls.length < 2 || size === 1) {
      for (const ball of balls) schedule(() => comment(ball))
      return
    }
    schedule(async () => {
      const entries = balls.map((ball, index) => ['ball' + index, ball] as const)
      const facts = Object.fromEntries(entries.map(([key, ball]) => [key, eventFacts(ball)]))
      const fields = Object.fromEntries(entries.map(([key]) => [key, null]))
      const result = await generate(
        'Write one line per JSON key. Treat every key as an independent delivery. Never mix details across keys. For each key: ' +
          instructions +
          ' Use neutral scoring language in complete sentences under 12 words. Use digits for runs and no numbers for dots, wickets or extras.',
        JSON.stringify(facts),
        fields,
        0.25,
        undefined,
        'batch',
      ).catch(() => undefined)
      for (const [key, ball] of entries) {
        if (result === null) {
          await blocked(ball)
          continue
        }
        let text: string | undefined
        if (result?.[key]) {
          try {
            text = checkLine(result[key], ball)
          } catch {
            // Leave rejected lines pending for recovery with their own facts.
          }
        }
        if (text && result) await save(ball, text, result.provider)
        else if (generate.localReady?.()) schedule(() => comment(ball, true))
      }
    })
  }

  function flush() {
    clearTimeout(flushTimer)
    flushTimer = undefined
    if (group.length) submit(group.splice(0))
  }

  // Claim due work in one short statement. Never hold a lock during inference.
  async function recover(matchId = 'demo') {
    if (waiting.length || jobs.size >= 4 || !capacity(matchId)) return
    const recap = deferredRecaps.get(matchId)
    if (recap) {
      deferredRecaps.delete(matchId)
      schedule(() => summarize(recap))
    }
    // Leave room for four live batches per minute and an innings recap.
    if (Date.now() < nextBackfill || !capacity(matchId)) return
    const rows = await db.query<PendingBall>(
      `WITH due AS (
        SELECT match_id,seq FROM balls WHERE match_id=$1 AND commentary_due_at <= now()
        ORDER BY seq DESC LIMIT 8 FOR UPDATE SKIP LOCKED
      )
      UPDATE balls b SET commentary_retries = commentary_retries + 1,
        commentary_due_at = CASE WHEN commentary_retries = 0 THEN now() + interval '2 minutes' END
      FROM due WHERE b.match_id=due.match_id AND b.seq=due.seq
      RETURNING b.match_id AS "matchId", b.seq, b.batter, b.bowler, b.outcome,
        b.innings, b.over_no AS "over", b.ball_no AS ball`,
      [matchId],
    )
    if (rows.length && generate.batchSize) nextBackfill = Date.now() + 60000
    for (const row of rows) {
      const index = recentIdle.findIndex((b) => b.matchId === row.matchId && b.seq === row.seq)
      if (index !== -1) recentIdle.splice(index, 1)
    }
    submit(rows)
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
    const size = capacity(event.matchId)
    // Idle or quota-limited deliveries already have a durable recovery date.
    if (!size) {
      if (event.score.finished) deferredRecaps.set(event.matchId, event)
      // Keep the visible tail handy. Never generate for an empty room.
      recentIdle.push(event)
      if (recentIdle.length > 5) recentIdle.shift()
      return
    }
    if (group.length && group[0].matchId !== event.matchId) flush()
    if (recentIdle.length) {
      // Fill the first live request with recent, unclaimed deliveries. Stay
      // well inside the 45-second recovery window even for a partial batch.
      const tail = recentIdle
        .splice(0)
        .filter(
          (b) =>
            b.matchId === event.matchId &&
            b.innings === event.innings &&
            event.time - b.time < 20000,
        )
      if (!group.length && size > 1) group.push(...tail.slice(1 - size))
    }
    if (!flushTimer) flushTimer = setTimeout(flush, size * 2500).unref()
    group.push(event)
    if (group.length >= size || event.score.finished) flush()
    if (event.score.finished) {
      deferredRecaps.delete(event.matchId)
      schedule(() => summarize(event))
    }
  }
  return {
    publish,
    recover,
    async drain() {
      flush()
      while (jobs.size) await Promise.allSettled(jobs)
    },
  }
}
