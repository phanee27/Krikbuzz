import { createServer } from 'node:http'
import express from 'express'
import { createApp } from './app.ts'
import { openDatabase } from './db/database.ts'
import { provisionAdmin } from './auth.ts'
import { startSimulator } from './simulator.ts'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 3000)
const db = await openDatabase(process.env.DATABASE_URL, process.env.PGLITE_DIR)
await provisionAdmin(db, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD)
console.log(
  process.env.DATABASE_URL ? 'Connected to PostgreSQL' : 'Local PostgreSQL ready (PGlite)',
)
const app = createApp(db)
const server = createServer(app)
let closeVite: (() => Promise<void>) | undefined

if (process.argv.includes('--production')) {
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

let stopSimulator: (() => Promise<void>) | undefined
server.listen(port, host, () => {
  stopSimulator = startSimulator(db)
  console.log(`Krikbuzz Live is running at http://${host}:${port}`)
})

async function shutdown() {
  const stopped = new Promise<void>((resolve) => server.close(() => resolve()))
  await stopSimulator?.()
  await closeVite?.()
  await stopped
  await db.close()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
