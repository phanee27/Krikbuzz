import express, { type ErrorRequestHandler } from 'express'
import type { Database } from './db/database.ts'
import { authRoutes, HttpError, requireAdmin } from './auth.ts'
import { matchRoutes } from './matches.ts'
import { insightRoutes } from './questions.ts'
import type { Generate } from './model.ts'
import type { createAlerts } from './alerts.ts'
import { chatRoutes } from './chat.ts'
import { createModerator, type Moderator } from './moderation.ts'
import type { Publish } from './simulator.ts'

// Keep the API independent of the port and the frontend so tests can start it in isolation.
export function createApp(
  db: Database,
  publish?: Publish,
  {
    moderate = createModerator(),
    generate,
    alerts,
  }: {
    moderate?: Moderator
    generate?: Generate
    alerts?: ReturnType<typeof createAlerts>
  } = {},
) {
  const app = express()
  app.disable('x-powered-by')
  app.use('/api', express.json({ limit: '16kb' }))
  app.use('/api/auth', authRoutes(db))
  app.use('/api/matches', matchRoutes(db, publish))
  if (alerts) app.use('/api/matches', alerts.routes)
  app.use('/api/matches', insightRoutes(db, generate))
  app.use('/api/matches', chatRoutes(db, moderate, publish))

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

  // Unknown API routes must never return the React page.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API endpoint' })
  })

  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || res.destroyed) return next(error)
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
