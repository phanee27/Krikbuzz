import express from 'express'

// Keep the API independent of the port and the frontend so tests can start it in isolation.
export function createApp() {
  const app = express()
  app.disable('x-powered-by')

  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store').json({ status: 'ok' })
  })

  // Unknown API routes must never return the React page.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API endpoint' })
  })

  return app
}
