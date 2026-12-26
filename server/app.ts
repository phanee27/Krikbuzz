import express, { type ErrorRequestHandler } from 'express'
import type { Database } from './db/database.ts'
import { authRoutes, HttpError, requireAdmin } from './auth.ts'

// Keep the API independent of the port and the frontend so tests can start it in isolation.
export function createApp(db: Database) {
  const app = express()
  app.disable('x-powered-by')
  app.use('/api', express.json({ limit: '16kb' }))
  app.use('/api/auth', authRoutes(db))

  app.get('/api/admin/stats', async (req, res) => {
    await requireAdmin(db, req)
    const [stats] = await db.query("SELECT count(*)::int AS fans FROM users WHERE role = 'fan'")
    res.set('Cache-Control', 'no-store').json(stats)
  })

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

  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message })
      return
    }
    if (error.status >= 400 && error.status < 500) {
      res.status(error.status).json({ error: 'Invalid request body.' })
      return
    }
    res.status(503).json({ error: 'Database unavailable' })
  }
  app.use('/api', handleError)

  return app
}
