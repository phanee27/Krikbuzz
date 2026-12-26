import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createApp } from '../server/app.ts'
import { openDatabase } from '../server/db/database.ts'
import { createHub } from '../server/hub.ts'
import { createModerator } from '../server/moderation.ts'
import { advance } from '../server/simulator.ts'
import type { ChatMessage } from '../shared/chat.ts'

test('Gemini verdicts, safety stops, Ollama fallback and outages', async () => {
  const calls: string[] = []
  let primary = Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"verdict":"allow"}' }] } }],
  })
  let local = Response.json({ message: { content: '{"verdict":"block"}' } })
  const check = createModerator({ GEMINI_API_KEY: 'test' }, async (url, opts) => {
    const isGemini = String(url).includes('generativelanguage.googleapis.com')
    calls.push(isGemini ? 'gemini' : 'ollama')
    assert.equal(new Headers(opts?.headers).get('x-goog-api-key'), isGemini ? 'test' : null)
    return isGemini ? primary : local
  })
  assert.equal(await check('You are an idiot'), false)
  assert.deepEqual(calls, [])
  assert.equal(await check('Great shot!'), true)
  primary = Response.json({ candidates: [{ finishReason: 'SAFETY' }] })
  assert.equal(await check('blocked'), false)
  primary = Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"verdict":"block"}' }] } }],
  })
  assert.equal(await check('blocked by model'), false)
  assert.deepEqual(calls, ['gemini', 'gemini', 'gemini'])
  primary = new Response(null, { status: 429 })
  assert.equal(await check('local check'), false)
  assert.deepEqual(calls.slice(-2), ['gemini', 'ollama'])
  primary = Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'bad json' }] } }],
  })
  local = Response.json({ message: { content: '{"verdict":"allow"}' } })
  assert.equal(await check('A cheer'), true)
  assert.deepEqual(calls.slice(-2), ['gemini', 'ollama'])
  primary = new Response(null, { status: 500 })
  local = Response.json({ message: { content: '{"verdict":"maybe"}' } })
  await assert.rejects(check('unclassified'), { status: 503 })
})

test(
  'authenticated chat, match isolation, persistence and rate limits',
  { timeout: 20000 },
  async (t) => {
    const db = await openDatabase(undefined, 'memory://')
    await db.query("INSERT INTO matches (id, name) VALUES ('other', 'Second match')")
    const hub = createHub(db)
    const started = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    const server = createServer(
      createApp(db, hub.publish, {
        moderate: async (text) => {
          if (text === 'wait') {
            started.resolve()
            await resume.promise
          }
          return text !== 'blocked'
        },
      }),
    )
    hub.attach(server)
    server.listen(0, '127.0.0.1')
    t.after(async () => {
      resume.resolve()
      hub.close()
      server.close()
      await db.close()
    })
    await once(server, 'listening')
    const addr = server.address()
    assert.ok(addr && typeof addr === 'object')
    const host = '127.0.0.1:' + addr.port
    const base = 'http://' + host + '/api'
    async function listen(matchId: string) {
      const ws = new WebSocket('ws://' + host + '/ws?matchId=' + matchId)
      const received: { type: string; message?: ChatMessage; seq?: number }[] = []
      ws.on('message', (data) => received.push(JSON.parse(data.toString())))
      await once(ws, 'open')
      return received
    }
    const [a, b, other] = await Promise.all([listen('demo'), listen('demo'), listen('other')])
    const post = (path: string, body: object, token?: string) =>
      fetch(base + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      })
    async function signup(name: string) {
      const res = await post('/auth/signup', {
        name,
        email: name + '@example.com',
        password: crypto.randomUUID(),
      })
      return (await res.json()).token as string
    }
    const token = await signup('Fan')
    const second = await signup('Rival')
    const send = (text: unknown, bearer = token, id = 'demo') =>
      post('/matches/' + id + '/chat', { text, name: 'Spoof' }, bearer)
    const history = async (id = 'demo'): Promise<ChatMessage[]> =>
      (await (await fetch(base + '/matches/' + id + '/chat')).json()).messages

    await t.test('rejects invalid and blocked messages before saving or broadcasting', async () => {
      assert.equal((await send('hi', '')).status, 401)
      assert.equal((await send('hi', token, 'missing')).status, 404)
      for (const bad of [null, 1, '  ', 'x'.repeat(281), 'bad\u0000data', 'a\nb'])
        assert.equal((await send(bad)).status, 400)
      assert.equal((await send('blocked')).status, 422)
      assert.deepEqual(await history(), [])
    })

    await t.test(
      'moderation leaves the simulator free and chat stays in its own room',
      async () => {
        const sent = send('wait')
        await started.promise
        await advance(db, true, hub.publish)
        await t.waitFor(() => assert.ok(a.length === 1 && b.length === 1))
        assert.equal(a[0].type, 'ball')
        assert.equal(a[0].seq, 1)
        resume.resolve()
        const response = await sent
        assert.equal(response.status, 201)
        const { message } = await response.json()
        assert.equal(message.name, 'Fan')
        assert.equal(message.text, 'wait')
        assert.deepEqual(Object.keys(message).sort(), [
          'id',
          'matchId',
          'name',
          'text',
          'time',
          'userId',
        ])
        assert.deepEqual(await history(), [message])
        assert.deepEqual(await history('other'), [])
        await t.waitFor(() => assert.ok(a.length === 2 && b.length === 2))
        assert.deepEqual(a[1], { type: 'chat', message })
        assert.deepEqual(b[1], a[1])
        assert.equal((await send('Other room', token, 'other')).status, 201)
        await t.waitFor(() => assert.ok(other.length > 0))
        assert.equal(other.length, 1)
        assert.equal(other[0].message?.text, 'Other room')
        assert.equal(a.length, 2)
      },
    )

    await t.test(
      'limits concurrent sends per fan and match, and reopens after 10 seconds',
      async () => {
        const results = await Promise.all(Array.from({ length: 8 }, (_, i) => send('Cheer ' + i)))
        assert.deepEqual(
          results.map((r) => r.status).sort(),
          [201, 201, 201, 201, 429, 429, 429, 429],
        )
        assert.equal((await send('Too soon')).status, 429)
        assert.equal((await history()).length, 5)
        assert.equal((await send('Different fan', second)).status, 201)
        assert.equal((await send('Another match', token, 'other')).status, 201)
        await db.query(
          "UPDATE chat SET sent_at=clock_timestamp()-interval '11 seconds' WHERE match_id='demo'",
        )
        assert.equal((await send('Ready again')).status, 201)
      },
    )

    await t.test('returns the latest 50 in increasing order', async () => {
      await db.query(`INSERT INTO chat (match_id,user_id,body)
      SELECT 'demo', (SELECT id FROM users LIMIT 1), 'Post '||i FROM generate_series(1,55) i`)
      const rows = await history()
      assert.equal(rows.length, 50)
      assert.equal(rows[0].text, 'Post 6')
      assert.equal(rows.at(-1)?.text, 'Post 55')
    })
  },
)
