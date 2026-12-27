import { createServer } from 'node:http'
import express from 'express'
import { createAlerts, pushKeys } from './alerts.ts'
import { createApp } from './app.ts'
import { openDatabase } from './db/database.ts'
import { provisionAdmin } from './auth.ts'
import { startSimulator } from './simulator.ts'
import { withInsights } from './insights.ts'
import { createHub } from './hub.ts'
import { runtime, maintenance } from './runtime.ts'
import { createModel } from './model.ts'

const { host, port, proxyHops, production, hosted } = runtime(process.env, process.argv)
if (hosted) process.env.COOKIE_SECURE = 'true'
const generate = createModel(process.env, fetch, { hosted })
const db = await openDatabase(process.env.DATABASE_URL, process.env.PGLITE_DIR)
await provisionAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD)
console.log(
  process.env.DATABASE_URL ? 'Connected to PostgreSQL' : 'Local PostgreSQL ready (PGlite)',
)
const hub = createHub(db)
const alerts = createAlerts(db, await pushKeys())
const insights = withInsights(
  db,
  (event) => {
    hub.publish(event)
    alerts.notify(event)
  },
  generate,
  hub.hasViewers,
)
const app = createApp(db, insights.publish, { alerts, generate, proxyHops, production })
const server = createServer(app)
hub.attach(server)
let closeVite: (() => Promise<void>) | undefined

if (production) {
  app.use(express.static('dist'))
} else {
  // Vite shares the HTTP server with Express, including hot reload during development.
  const { createServer: createViteServer } = await import('vite')
  const vite = await createViteServer({
    configLoader: 'native',
    server: { middlewareMode: true, ws: { server } },
  })
  app.use(vite.middlewares)
  closeVite = () => vite.close()
}

let stopMaintenance: (() => Promise<void>) | undefined
let stopSimulator: (() => Promise<void>) | undefined
server.listen(port, host, () => {
  stopMaintenance = maintenance(db, insights.recover)
  stopSimulator = startSimulator(db, insights.publish)
  console.log(`Krikbuzz Live is running at http://${host}:${port}`)
})

async function shutdown() {
  const stopped = new Promise<void>((resolve) => server.close(() => resolve()))
  await Promise.all([stopSimulator?.(), stopMaintenance?.()])
  hub.close()
  await closeVite?.()
  await stopped
  await Promise.all([insights.drain(), alerts.drain()])
  await db.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
