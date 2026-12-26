import express, { type ErrorRequestHandler } from 'express'
import type { Database } from './db/database.ts'

// Keep the API independent of the port and the frontend so tests can start it in isolation.
export function createApp(db: Database) {
  const app = express()
  app.disable('x-powered-by')

  app.get('/api/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store')
    await db.query('SELECT 1')
    res.json({ status: 'ok' })
  })

  app.get('/api/matches', async (_req, res) => {
    const matches = await db.query(
      'SELECT id, name, status, last_seq AS seq, score FROM matches ORDER BY id',
    )
    res.json({ matches })
  })

  // Unknown API routes must never return the React page.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API endpoint' })
  })

  const databaseError: ErrorRequestHandler = (_error, _req, res, _next) => {
    res.status(503).json({ error: 'Database unavailable' })
  }
  app.use('/api', databaseError)

  return app
}
