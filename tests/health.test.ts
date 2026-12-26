import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createApp } from '../server/app.ts'

test('health endpoint matches the evaluator contract', async (t) => {
  const server = createApp().listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}`

  const health = await fetch(url + '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await health.json(), { status: 'ok' })

  const missing = await fetch(url + '/api/unknown')
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('content-type') ?? '', /application\/json/)
})
