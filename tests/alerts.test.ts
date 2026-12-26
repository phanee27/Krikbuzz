import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import * as webpush from 'web-push'
import { createApp } from '../server/app.ts'
import { createAlerts } from '../server/alerts.ts'
import { openDatabase } from '../server/db/database.ts'
import { advance } from '../server/simulator.ts'

test(
  'wicket notifications are opt-in, match-scoped and independent of live scores',
  { timeout: 20000 },
  async (t) => {
    const db = await openDatabase(undefined, 'memory://')
    const keys = webpush.generateVAPIDKeys()
    const pause = Promise.withResolvers<void>()
    const pushed: { seq: number; title: string; body: string }[] = []
    const requests: webpush.RequestDetails[] = []
    const alerts = createAlerts(db, keys, async (target, payload, options) => {
      if (target.endpoint.endsWith('expired')) throw Object.assign(Error(), { statusCode: 410 })
      requests.push(webpush.generateRequestDetails(target, payload, options))
      pushed.push(JSON.parse(payload))
      await pause.promise
    })
    const server = createApp(db, alerts.notify, { alerts }).listen(0, '127.0.0.1')
    t.after(async () => {
      server.close()
      pause.resolve()
      await alerts.drain()
      await db.close()
    })
    await once(server, 'listening')
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const base = 'http://127.0.0.1:' + addr.port + '/api'
    const url = base + '/matches/demo/alerts'
    const device = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/test-device',
      keys: {
        p256dh: webpush.generateVAPIDKeys().publicKey,
        auth: randomBytes(16).toString('base64url'),
      },
    }
    const signup = await fetch(base + '/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Fan',
        email: 'fan@example.com',
        password: crypto.randomUUID(),
      }),
    })
    const { token } = await signup.json()
    const change = (endpoint = device.endpoint, game = 1, method = 'POST', auth = token) =>
      fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + auth },
        body: JSON.stringify({ subscription: { ...device, endpoint }, game }),
      })
    const roll = t.mock.method(Math, 'random', () => 0)
    const bowl = async (draw: number) => {
      roll.mock.mockImplementation(() => draw)
      return advance(db, true, alerts.notify)
    }
    await bowl(0)
    await t.test('public configuration, authentication and push service validation', async () => {
      assert.deepEqual(await (await fetch(url)).json(), { publicKey: keys.publicKey })
      assert.equal((await change(undefined, 1, 'POST', 'invalid')).status, 401)
      assert.equal((await change(undefined, 2)).status, 409)
      assert.equal((await change('https://example.com/fcm/send/foo')).status, 400)
      assert.equal((await change('http://fcm.googleapis.com/fcm/send/foo')).status, 400)
      assert.equal((await change()).status, 204)
      assert.equal((await change()).status, 204)
      assert.equal((await change(device.endpoint + '-expired')).status, 204)
      assert.equal((await db.query('SELECT game FROM wicket_alerts')).length, 2)
    })
    await t.test(
      'only actual wickets trigger an encrypted push, with expired devices removed',
      async () => {
        await bowl(0.94) // no-ball
        await bowl(0.99) // free hit
        assert.equal(pushed.length, 0)
        const wicket = await bowl(0.99)
        await t.waitFor(() => assert.equal(pushed.length, 1))
        assert.equal(wicket.ball?.seq, pushed[0].seq)
        assert.match(pushed[0].title, /Wicket! India 1\/1/)
        assert.match(pushed[0].body, /Mitchell Starc bowls Rohit Sharma/)
        assert.equal(requests[0].headers.TTL, 45)
        assert.ok(Buffer.isBuffer(requests[0].body))
        assert.ok(!requests[0].body.includes('Sharma'))
        const next = await bowl(0)
        assert.equal(next.ball?.seq, pushed[0].seq + 1)
        pause.resolve()
        await alerts.drain()
        assert.equal((await db.query('SELECT game FROM wicket_alerts')).length, 1)
      },
    )
    await t.test('unsubscribe and game end prevent further pushes', async () => {
      assert.equal((await change(undefined, 1, 'DELETE')).status, 204)
      await bowl(0.99)
      await alerts.drain()
      assert.equal(pushed.length, 1)
      for (let i = 0; i < 8; i++) await bowl(0.99)
      assert.equal((await change()).status, 204)
      const finish = await bowl(0.8)
      assert.ok(finish.score?.result)
      await alerts.drain()
      assert.deepEqual(await db.query('SELECT game FROM wicket_alerts'), [])
      assert.equal((await change()).status, 409)
      await bowl(0.99)
      await alerts.drain()
      assert.equal(pushed.length, 1)
    })
  },
)
