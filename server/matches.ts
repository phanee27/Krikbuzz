import { pipeline } from 'node:stream/promises'
import { Router } from 'express'
import { HttpError, requireAdmin } from './auth.ts'
import { advance, readBalls, type Publish } from './simulator.ts'
import type { Database } from './db/database.ts'
import { predictionRoutes } from './predictions.ts'
import { nextOver } from '../shared/predictions.ts'

export function parseSince(value: unknown) {
  if (value === undefined) return 0
  if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new HttpError(400, 'Use a non-negative integer for since.')
  }
  return Number(value)
}

// Capture the current sequence once. A long response must finish even while
// the simulator adds new deliveries. Stream pages to bound memory usage.
async function* historyJson(db: Database, id: string, since: number, through: number) {
  let cursor = since
  yield '{"balls":['
  while (cursor < through) {
    const page = await readBalls(db, id, cursor, through)
    if (!page.length) throw Error('Missing delivery history')
    if (cursor !== since) yield ','
    yield page.map((ball) => JSON.stringify(ball)).join(',')
    cursor = page[page.length - 1].seq
  }
  yield ']}'
}

export function matchRoutes(db: Database, publish?: Publish) {
  const router = Router()

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.use('/demo', predictionRoutes(db))

  router.get('/', async (_req, res) => {
    const matches = await db.query(
      'SELECT id, name, status, last_seq AS seq, score FROM matches ORDER BY id',
    )
    res.json({ matches: matches.map((match) => ({ ...match, nextOver: nextOver(match.score) })) })
  })

  router.get('/demo/snapshot', async (_req, res) => {
    const [match] = await db.query("SELECT last_seq AS seq, score FROM matches WHERE id = 'demo'")
    const balls = await readBalls(db, 'demo', Math.max(0, match.seq - 256), match.seq)
    res.json({ ...match, balls })
  })

  router.get('/:id/balls', async (req, res) => {
    const since = parseSince(req.query.since)
    const { id } = req.params
    const [match] = await db.query('SELECT last_seq FROM matches WHERE id = $1', [id])
    if (!match) throw new HttpError(404, 'Unknown match.')
    res.type('json')
    await pipeline(historyJson(db, id, since, match.last_seq), res)
  })

  router.post('/:id/simulate', async (req, res) => {
    await requireAdmin(db, req)
    if (req.params.id !== 'demo') throw new HttpError(404, 'Unknown match.')
    const { ball, score } = await advance(db, true, publish)
    res.json({ ball, score })
  })

  return router
}
