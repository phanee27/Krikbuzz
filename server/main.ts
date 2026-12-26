import { createServer } from 'node:http'
import express from 'express'
import { createApp } from './app.ts'

const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 3000)
const app = createApp()
const server = createServer(app)

if (process.argv.includes('--production')) {
  app.use(express.static('dist'))
} else {
  // Vite shares the HTTP server with Express, including hot reload during development.
  const { createServer: createViteServer } = await import('vite')
  const vite = await createViteServer({
    configLoader: 'native',
    server: { middlewareMode: true, hmr: { server } },
  })
  app.use(vite.middlewares)
}

server.listen(port, host, () => {
  console.log(`Krikbuzz Live is running at http://${host}:${port}`)
})
