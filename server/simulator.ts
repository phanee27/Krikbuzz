import { setTimeout as sleep } from 'node:timers/promises'
import {
  ballsPerOver,
  deliveryFacts,
  type Ball,
  type Delivery,
  type Score,
  type LiveBall,
} from '../shared/cricket.ts'
import { drawOutcome, playBall } from './cricket.ts'
import type { Database } from './db/database.ts'
import { leaderboard, settleOver } from './predictions.ts'
import type { ChatEvent } from '../shared/chat.ts'
import type { Provider, InsightEvent } from '../shared/insights.ts'
import type { LeaderboardEvent } from '../shared/predictions.ts'

const intervalMs = 2500
export type Publish = (event: LiveBall | LeaderboardEvent | ChatEvent | InsightEvent) => void
type MatchRow = { last_seq: number; score: Score | null; wait_ms: number }
type StoredBall = Delivery & {
  matchId: string
  seq: number
  time: number
  commentary: string | null
  provider: Provider | null
}

const ballFields = `match_id AS "matchId", seq, innings, over_no AS "over", ball_no AS ball,
  batter, bowler, outcome, CASE WHEN commentary_provider IS NOT NULL THEN commentary END AS commentary,
  commentary_provider AS provider, floor(extract(epoch FROM delivered_at) * 1000)::float8 AS time`

function toBall(row: StoredBall): Ball {
  return {
    type: 'ball',
    ...row,
    aiCommentary: !!row.commentary,
    ...deliveryFacts(row.outcome),
  }
}

// Use the same event shape for a new delivery and a historical one.
export async function readBalls(db: Database, matchId: string, since: number, through: number) {
  const rows = await db.query<StoredBall>(
    `SELECT ${ballFields} FROM balls
     WHERE match_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq LIMIT 256`,
    [matchId, since, through],
  )
  return rows.map(toBall)
}

// Locking the fixture serializes manual and automatic deliveries. A second timer
// checks the updated due time under the lock before generating another ball.
export async function advance(db: Database, force = false, publish?: Publish) {
  const result = await db.transaction(async (tx) => {
    const [match] = await tx.query<MatchRow>(
      `SELECT last_seq, score, ceil(extract(epoch FROM (next_ball_at - clock_timestamp())) * 1000)::float8 AS wait_ms
       FROM matches WHERE id = 'demo' FOR UPDATE`,
    )
    if (!match) throw Error('Missing demo match')
    if (!force && match.wait_ms > 0) return { waitMs: match.wait_ms }

    const seq = match.last_seq + 1
    const { delivery, score } = playBall(match.score, drawOutcome())
    const { innings, over, ball, batter, bowler, outcome } = delivery
    const [stored] = await tx.query<StoredBall>(
      `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, batter, bowler, outcome, commentary_due_at)
       VALUES ('demo', $1, $2, $3, $4, $5, $6, $7, clock_timestamp() + interval '45 seconds') RETURNING ${ballFields}`,
      [seq, innings, over, ball, batter, bowler, outcome],
    )
    await tx.query(
      `UPDATE matches SET last_seq = $1, score = $2, status = 'live',
        next_ball_at = (SELECT delivered_at FROM balls WHERE match_id = 'demo' AND seq = $1)
                       + $3 * interval '1 millisecond'
       WHERE id = 'demo'`,
      [seq, JSON.stringify(score), intervalMs],
    )
    const event = toBall(stored)
    const ended = score.finished || (event.legal && event.ball === ballsPerOver)
    const scored = ended && (await settleOver(tx.query, score))
    return { waitMs: intervalMs, ball: event, score, scored }
  })
  if (result.ball) publish?.({ ...result.ball, score: result.score })
  if (result.scored && publish) {
    const seq = result.ball.seq
    void leaderboard(db)
      .then((rows) => publish({ type: 'leaderboard', seq, leaderboard: rows }))
      .catch((error) => console.error('Leaderboard update failed:', error.message))
  }
  return result
}

// Wait for each commit before scheduling the next one. No client needs to be connected.
export function startSimulator(db: Database, publish?: Publish) {
  const controller = new AbortController()
  const { signal } = controller
  async function run() {
    while (!signal.aborted) {
      const started = performance.now()
      let delay = 500
      try {
        const { waitMs } = await advance(db, false, publish)
        delay = Math.max(10, waitMs - (performance.now() - started))
      } catch (error) {
        console.error('Delivery failed, retrying:', (error as Error).message)
      }
      await sleep(delay, undefined, { signal }).catch((error) => {
        if (!signal.aborted) throw error
      })
    }
  }
  const task = run()
  return async () => {
    controller.abort()
    await task
  }
}
