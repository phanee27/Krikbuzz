import { Router } from 'express'
import { HttpError, requireUser } from './auth.ts'
import type { Database } from './db/database.ts'
import { oversPerInnings, type Score } from '../shared/cricket.ts'
import {
  buckets,
  eventOptions,
  eventsInOver,
  nextOver,
  pointsFor,
  type Prediction,
  type Leader,
} from '../shared/predictions.ts'

const fields = `innings, over_no AS "over", bucket, points, actual_runs AS "actualRuns", voided,
  event_pick AS "event", event_hit AS "eventHit"`

export function leaderboard(db: Database) {
  return db.query<Leader>(
    `SELECT user_id AS "userId", name, sum(points)::int AS points, count(*)::int AS played,
      (count(*) FILTER (WHERE points=10))::int AS correct,
      (rank() OVER (ORDER BY sum(points) DESC))::int AS rank
     FROM predictions JOIN users ON user_id = users.id
     WHERE match_id = 'demo' AND points IS NOT NULL AND NOT voided
     GROUP BY user_id, name
     ORDER BY points DESC, correct DESC, name, user_id LIMIT 100`,
  )
}

// Runs inside the delivery transaction. A retry cannot score an already settled pick.
export async function settleOver(query: Database['query'], score: Score) {
  const points = buckets.map((bucket) => pointsFor(bucket, score.overRuns))
  const scored = await query(
    `UPDATE predictions SET actual_runs = $3,
       event_hit = CASE WHEN event_pick IS NOT NULL THEN event_pick = ANY($7::text[]) END,
       points = CASE bucket WHEN '0-5' THEN $4::smallint WHEN '6-10' THEN $5::smallint ELSE $6::smallint END
     WHERE match_id='demo' AND innings=$1 AND over_no=$2 AND points IS NULL AND NOT voided
     RETURNING 1`,
    [score.innings, score.over, score.overRuns, ...points, eventsInOver(score.thisOver)],
  )
  if (score.finished) {
    await query(
      `UPDATE predictions SET voided=true
       WHERE match_id='demo' AND innings=$1 AND over_no>$2 AND points IS NULL AND NOT voided`,
      [score.innings, score.over],
    )
  }
  return scored.length > 0
}

export function predictionRoutes(db: Database) {
  const router = Router()

  router.post('/predictions', async (req, res) => {
    const user = await requireUser(db, req)
    const { innings, over, bucket, event = null } = req.body ?? {}
    if (event !== null && !eventOptions.includes(event)) {
      throw new HttpError(400, 'Choose a valid over event.')
    }
    if (
      !Number.isSafeInteger(innings) ||
      innings < 1 ||
      !Number.isInteger(over) ||
      over < 1 ||
      over > oversPerInnings ||
      !buckets.includes(bucket)
    ) {
      throw new HttpError(400, 'Choose an innings, an over and a valid runs range.')
    }

    const prediction = await db.transaction(async (tx) => {
      const [match] = await tx.query("SELECT score FROM matches WHERE id='demo' FOR UPDATE")
      const next = nextOver(match.score)
      if (innings !== next.innings || over !== next.over) {
        throw new HttpError(409, 'Predictions are open only for the next over.')
      }
      const [pick] = await tx.query<Prediction>(
        `INSERT INTO predictions (match_id, innings, over_no, user_id, bucket, event_pick)
         VALUES ('demo', $1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING ${fields}`,
        [innings, over, user.id, bucket, event],
      )
      if (!pick) throw new HttpError(409, 'You already picked a range for this over.')
      return pick
    })
    res.status(201).json(prediction)
  })

  router.get('/predictions', async (req, res) => {
    const user = await requireUser(db, req)
    const predictions = await db.query<Prediction>(
      `SELECT ${fields} FROM predictions WHERE match_id='demo' AND user_id=$1
        ORDER BY innings DESC, over_no DESC LIMIT 20`,
      [user.id],
    )
    res.json({ predictions })
  })

  router.get('/leaderboard', async (_req, res) => {
    res.json({ leaderboard: await leaderboard(db) })
  })
  return router
}
