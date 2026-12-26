import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { WebSocket } from 'ws'
import type { Ball, Score } from '../shared/cricket.ts'
import { createApp } from '../server/app.ts'
import { openDatabase, type Database } from '../server/db/database.ts'
import { createHub } from '../server/hub.ts'
import { advance } from '../server/simulator.ts'
import { provisionAdmin } from '../server/auth.ts'

test(
  'WebSocket orders overlapping replay, simulator and admin deliveries',
  { timeout: 12000 },
  async (t) => {
    const db = await openDatabase(undefined, 'memory://')
    // Pause the first history query after it reads the snapshot sequence.
    const paused = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const delayed: Database = {
      ...db,
      async query(sql, params) {
        if (sql.includes('FROM balls')) {
          paused.resolve()
          await resume.promise
        }
        return db.query(sql, params)
      },
    }
    const hub = createHub(delayed)
    const server = createServer(createApp(db, hub.publish))
    hub.attach(server)
    server.listen(0, '127.0.0.1')
    t.after(async () => {
      resume.resolve()
      hub.close()
      server.close()
      await db.close()
    })
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address === 'object')
    const base = '127.0.0.1:' + address.port
    const api = 'http://' + base + '/api'
    const url = 'ws://' + base + '/ws?matchId=demo&since='
    const admin = { email: 'admin@example.com', password: crypto.randomUUID() }
    await provisionAdmin(db, admin.email, admin.password)
    const login = await fetch(api + '/auth/login', {
      method: 'POST',
      body: JSON.stringify(admin),
      headers: { 'Content-Type': 'application/json' },
    })
    const { token } = await login.json()
    for (let i = 0; i < 260; i++) await advance(db, true, hub.publish)
    const snapshot = await (await fetch(api + '/matches/demo/snapshot')).json()
    assert.equal(snapshot.seq, 260)
    assert.equal(snapshot.balls.length, 256)
    assert.equal(snapshot.balls.at(-1).seq, 260)

    const socket = new WebSocket(url + '2')
    const received: (Ball & { score?: Score })[] = []
    socket.on('message', (data) => received.push(JSON.parse(data.toString())))
    await paused.promise
    await advance(db, true, hub.publish)
    await advance(db, true, hub.publish)
    assert.equal(received.length, 0)
    resume.resolve()
    await t.waitFor(() => assert.ok(received.length >= 260))
    const manual = await fetch(api + '/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
    })
    assert.equal(manual.status, 200)
    await t.waitFor(() => assert.ok(received.length >= 261))
    assert.deepEqual(
      received.map((b) => b.seq),
      Array.from({ length: 261 }, (_, i) => i + 3),
    )
    assert.deepEqual(received.at(-1)?.score, (await manual.json()).score)
    assert.equal(received[257].score?.runs, snapshot.score.runs)
    socket.terminate()
    const ahead = new WebSocket(url + '900')
    const [code] = await once(ahead, 'close')
    assert.equal(code, 1008)

    for (const invalid of [url + '-1', url + '1&since=2', url.replace('demo', 'missing') + '0']) {
      const bad = new WebSocket(invalid)
      const [error] = await once(bad, 'error')
      assert.match(error.message, /400/)
    }
  },
)
