import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createApp } from '../server/app.ts'
import { openDatabase } from '../server/db/database.ts'

test('database-backed API matches the evaluator contract', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  const server = createApp(db).listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await db.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}`

  const health = await fetch(url + '/api/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await health.json(), { status: 'ok' })

  const matches = await fetch(url + '/api/matches')
  assert.equal(matches.status, 200)
  assert.deepEqual(await matches.json(), {
    matches: [
      {
        id: 'demo',
        name: 'India vs Australia',
        status: 'scheduled',
        seq: 0,
        score: null,
        nextOver: { innings: 1, over: 1 },
      },
    ],
  })

  const missing = await fetch(url + '/api/unknown')
  assert.equal(missing.status, 404)
  assert.match(missing.headers.get('content-type') ?? '', /application\/json/)

  t.mock.method(db, 'query', async () => {
    throw new Error('private connection details')
  })
  const outage = await fetch(url + '/api/health')
  assert.equal(outage.status, 503)
  assert.deepEqual(await outage.json(), { error: 'Database unavailable' })
})
