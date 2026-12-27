import { rateLimit } from 'express-rate-limit'
import express, { type ErrorRequestHandler } from 'express'
import type { Database } from './db/database.ts'
import { authRoutes, HttpError, requireAdmin } from './auth.ts'
import { matchRoutes } from './matches.ts'
import { insightRoutes } from './questions.ts'
import { createModel, type Generate } from './model.ts'
import type { createAlerts } from './alerts.ts'
import { chatRoutes } from './chat.ts'
import { moderatorFor, type Moderator } from './moderation.ts'
import type { Publish } from './simulator.ts'

// Keep the API independent of the port and the frontend so tests can start it in isolation.
export function createApp(
  db: Database,
  publish?: Publish,
  {
    generate = createModel(),
    moderate = moderatorFor(generate),
    proxyHops = 0,
    production = false,
    alerts,
  }: {
    proxyHops?: number
    production?: boolean
    moderate?: Moderator
    generate?: Generate
    alerts?: ReturnType<typeof createAlerts>
  } = {},
) {
  const app = express()
  app.disable('x-powered-by')
  if (proxyHops) app.set('trust proxy', proxyHops)
  app.use((_req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'same-origin')
    res.set('X-Frame-Options', 'DENY')
    if (production)
      res.set(
        'Content-Security-Policy',
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; img-src 'self' data:",
      )
    next()
  })
  const limit = (count: number, skipSuccessfulRequests = false) =>
    rateLimit({
      windowMs: 60000,
      limit: count,
      skipSuccessfulRequests,
      legacyHeaders: false,
      standardHeaders: 'draft-7',
      message: { error: 'Too many requests. Please try again in a minute.' },
    })
  app.post('/api/auth/signup', limit(12))
  app.post('/api/auth/login', limit(15, true))
  app.post('/api/matches/:id/ask', limit(30))
  app.post('/api/matches/:id/simulate', limit(30))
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
