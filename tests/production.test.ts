import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createApp } from '../server/app.ts'
import { openDatabase } from '../server/db/database.ts'
import { withInsights } from '../server/insights.ts'
import { createModel, type Generate } from '../server/model.ts'
import { moderatorFor } from '../server/moderation.ts'
import { answerQuestion } from '../server/questions.ts'
import { maintenance, runtime } from '../server/runtime.ts'
import { advance, readBalls, type Publish } from '../server/simulator.ts'
import { playBall } from '../server/cricket.ts'

const gemini = (text: string) =>
  Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })

test('hosted startup checks configuration before opening any database', () => {
  const args = ['--hosted']
  assert.throws(() => runtime({}, args), /DATABASE_URL/)
  const db = { DATABASE_URL: 'postgres://example.invalid/app' }
  assert.equal(runtime(db, args).hosted, true)
  assert.throws(
    () => runtime({ ...db, AI_PROVIDER: 'ollama', GEMINI_API_KEY: 'test' }, args),
    /OLLAMA_URL/,
  )
  assert.throws(() => runtime({ TRUST_PROXY_HOPS: 'true' }, []), /TRUST_PROXY_HOPS/)
  assert.throws(() => createModel({ GEMINI_RPM: 'unlimited' }), /GEMINI_RPM/)
  assert.deepEqual(
    runtime({ ...db, GEMINI_API_KEY: 'test', PORT: '8080', TRUST_PROXY_HOPS: '1' }, args),
    {
      hosted: true,
      production: true,
      host: '0.0.0.0',
      port: 8080,
      proxyHops: 1,
    },
  )
  assert.equal(runtime({}, ['--production']).host, '127.0.0.1')
})

test('hosted mode without keys refuses AI and chat without calling a local server', async () => {
  let requests = 0
  const model = createModel(
    {},
    async () => {
      requests++
      return gemini('unexpected')
    },
    { hosted: true },
  )
  await assert.rejects(answerQuestion('Score?', playBall(null, '4').score, 1, model), {
    status: 503,
  })
  await assert.rejects(moderatorFor(model)('Good shot'), { status: 503 })
  assert.equal(requests, 0)
})

test('one Gemini budget across questions and moderation, including longer Retry-After', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const score = playBall(null, '4').score
  const calls: string[] = []
  const generate = createModel(
    { GEMINI_API_KEY: 'test', GEMINI_RPM: '1', GEMINI_DAILY_LIMIT: '2' },
    async (url) => {
      if (String(url).includes('googleapis.com')) {
        calls.push('Gemini')
        return gemini('Rohit Sharma leads on [runs] runs.')
      }
      calls.push('Ollama')
      return Response.json({ message: { content: '{"verdict":"allow"}' } })
    },
  )
  const moderate = moderatorFor(generate)
  const ask = () => answerQuestion('Top scorer?', score, 1, generate)
  await ask()
  await moderate('A good start')
  t.mock.timers.tick(60000)
  await ask()
  t.mock.timers.tick(60000)
  await moderate('Well played!')
  t.mock.timers.tick(86400000)
  await ask()
  assert.deepEqual(calls, ['Gemini', 'Ollama', 'Gemini', 'Ollama', 'Gemini'])

  let attempts = 0
  const throttled = createModel({ GEMINI_API_KEY: 'test' }, async (url) => {
    if (String(url).includes('googleapis.com')) {
      attempts++
      return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
    }
    return Response.json({ message: { content: '{"verdict":"allow"}' } })
  })
  const check = moderatorFor(throttled)
  await check('great')
  t.mock.timers.tick(61000)
  await check('again')
  assert.equal(attempts, 1)
  t.mock.timers.tick(60000)
  await check('hello')
  assert.equal(attempts, 2)
})

test('top scorer handles zero and tied scores without naming a false winner', async () => {
  const first = playBall(null, '1').score
  const tied = playBall(first, '1').score
  const zero = playBall(null, '0').score
  const model = (text: string) =>
    createModel({ AI_PROVIDER: 'ollama' }, async () =>
      Response.json({ message: { content: text } }),
    )
  const ask = (score: typeof tied, draft: string) =>
    answerQuestion('Top scorer?', score, 2, model(draft))
  await assert.rejects(ask(tied, 'Rohit Sharma leads with 1 run.'), { status: 503 })
  await assert.rejects(ask(zero, 'The top scorer is 0.'), { status: 503 })
  assert.match((await ask(zero, 'No one leads yet.')).answer, /No one/)
  assert.match(
    (await ask(tied, 'Rohit Sharma and Shubman Gill share the lead on 1 run each.')).answer,
    /Gill/,
  )
})

test('idle balls defer without spending retries, then backfill once and batch live Gemini lines', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  t.after(() => db.close())
  t.mock.method(Math, 'random', () => 0.78)
  let watching = false
  let bad = false
  const inputs: object[] = []
  const generate = createModel(
    { GEMINI_API_KEY: 'test' },
    async (url, init) => {
      const input = JSON.parse(JSON.parse(String(init?.body)).contents[0].parts[0].text)
      inputs.push(input)
      const line = (name: string) => name + ' scored four.'
      if (input.batter) return gemini(line(input.batter))
      const lines = Object.fromEntries(Object.keys(input).map((k) => [k, line(input[k].batter)]))
      if (bad) lines.ball0 = 'Rohit Sharma hits a six.'
      return gemini(JSON.stringify(lines))
    },
    { hosted: true },
  )
  const events: Parameters<Publish>[0][] = []
  const worker = withInsights(
    db,
    (e) => events.push(e),
    generate,
    () => watching,
  )
  const deliver = () => advance(db, true, worker.publish)
  for (let i = 0; i < 7; i++) await deliver()
  assert.equal(inputs.length, 0)
  assert.equal(events.length, 7)
  await deliver()
  await worker.drain()
  await db.query('UPDATE balls SET commentary_due_at=now()')
  await worker.recover()
  assert.equal(inputs.length, 0)
  assert.ok(
    (await db.query('SELECT commentary_retries FROM balls')).every(
      (b) => b.commentary_retries === 0,
    ),
  )
  watching = true
  await worker.recover()
  await worker.drain()
  assert.equal(inputs.length, 1)
  assert.equal(Object.keys(inputs[0]).length, 8)
  assert.equal(events.filter((e) => e.type === 'commentary').length, 8)
  bad = true
  for (let i = 0; i < 6; i++) await deliver()
  await worker.drain()
  assert.equal(inputs.length, 2)
  assert.equal(Object.keys(inputs[1]).length, 6)
  const balls = await readBalls(db, 'demo', 8, 14)
  assert.equal(balls[0].commentary, null)
  assert.ok(balls.slice(1).every((b) => b.provider === 'Gemini' && b.commentary?.includes('four')))
  await db.query('UPDATE balls SET commentary_due_at=now() WHERE seq=9')
  await worker.recover()
  await worker.drain()
  assert.equal(inputs.length, 2)
})

test('a failed live batch makes no per-ball cloud retries or claims during cooldown', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  t.after(() => db.close())
  let calls = 0
  const model = createModel(
    { GEMINI_API_KEY: 'test' },
    async () => {
      calls++
      return new Response(null, { status: 429 })
    },
    { hosted: true },
  )
  const worker = withInsights(db, () => {}, model)
  for (let i = 0; i < 12; i++) await advance(db, true, worker.publish)
  await worker.drain()
  await db.query('UPDATE balls SET commentary_due_at=now()')
  await worker.recover()
  await worker.drain()
  assert.equal(calls, 1)
  assert.ok(
    (await db.query('SELECT * FROM balls')).every(
      (b) => b.commentary_retries === 0 && b.commentary_due_at && b.commentary === null,
    ),
  )
  assert.equal(model.batchSize?.(true), 0)
})

test('Gemini preserves the interactive reserve across minute and day caps', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const model = createModel(
    { GEMINI_API_KEY: 'test', GEMINI_DAILY_LIMIT: '10', GEMINI_INTERACTIVE_RESERVE: '2' },
    async () => gemini('generated'),
    { hosted: true },
  )
  const background = () => model('Comment', 'ball', { commentary: null })
  for (let i = 0; i < 6; i++) await background()
  await assert.rejects(background())
  t.mock.timers.tick(60000)
  await background()
  await background()
  await assert.rejects(background())
  for (let i = 0; i < 2; i++) await model('Ask', 'score', { answer: null })
  await assert.rejects(model('Ask', 'score', { answer: null }))
})

test('recover missed lines after a restart, bound attempts and leave safety stops alone', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  t.after(() => db.close())
  t.mock.method(Math, 'random', () => 0.78)
  const failed: Generate = async () => {
    throw Error('offline')
  }
  const before = withInsights(db, () => {}, failed)
  await advance(db, true, before.publish)
  await before.drain()
  await advance(db, true) // simulates losing the process right after commit
  const blocked = withInsights(
    db,
    () => {},
    async () => null,
  )
  await advance(db, true, blocked.publish)
  await blocked.drain()
  const forceDue = () =>
    db.query('UPDATE balls SET commentary_due_at=now() WHERE commentary_due_at IS NOT NULL')
  await forceDue()
  await before.recover()
  await before.drain()
  const lines: number[] = []
  const after = withInsights(
    db,
    (e) => {
      if (e.type === 'commentary') lines.push(e.seq)
    },
    createModel({ GEMINI_API_KEY: 'test' }, async () =>
      gemini(
        JSON.stringify({
          ball0: 'Rohit Sharma hits four.',
          ball1: 'Rohit Sharma scores four runs.',
        }),
      ),
    ),
  )
  await after.recover()
  await after.drain()
  assert.deepEqual(lines, [])
  await forceDue()
  await Promise.all([after.recover(), after.recover()])
  await after.drain()
  assert.deepEqual(lines.sort(), [1, 2])
  await advance(db, true, before.publish)
  await before.drain()
  for (let i = 0; i < 3; i++) {
    await forceDue()
    await before.recover()
    await before.drain()
  }
  const rows = await db.query(
    'SELECT commentary_retries, commentary_due_at FROM balls ORDER BY seq',
  )
  assert.deepEqual(
    rows.map((r) => r.commentary_retries),
    [2, 2, 0, 2],
  )
  assert.ok(rows.every((r) => r.commentary_due_at === null))
  assert.equal((await readBalls(db, 'demo', 0, 4)).length, 4)
})

test('maintenance expires only old sessions and preserves all deliveries', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  t.after(() => db.close())
  const [fan] = await db.query(
    "INSERT INTO users(email,name,password_hash) VALUES('fan@example.com','Fan','test') RETURNING id",
  )
  await db.query(
    `INSERT INTO sessions(token_hash,user_id,expires_at) VALUES
 ('expired',$1,now()-interval '1 second'),('active',$1,now()+interval '1 day')`,
    [fan.id],
  )
  await advance(db, true)
  let checked = false
  const stop = maintenance(db, async () => {
    checked = true
  })
  await stop()
  assert.ok(checked)
  assert.deepEqual(await db.query('SELECT token_hash FROM sessions'), [{ token_hash: 'active' }])
  assert.equal((await readBalls(db, 'demo', 0, 1)).length, 1)
})

test('production API limits requests, shares in-flight answers and invalidates changed facts', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  const gate = Promise.withResolvers<void>()
  let calls = 0
  const generate: Generate = async (_, input) => {
    calls++
    await gate.promise
    return { provider: 'Ollama', answer: JSON.parse(input).facts['[score]'] }
  }
  const server = createApp(db, undefined, { generate, production: true, proxyHops: 1 }).listen(
    0,
    '127.0.0.1',
  )
  t.after(async () => {
    gate.resolve()
    server.close()
    await db.close()
  })
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const url = 'http://127.0.0.1:' + addr.port + '/api'
  const post = (path: string, body: unknown = {}, ip = '192.0.2.1') =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify(body),
    })
  const ask = () => post('/matches/demo/ask', { question: 'Score?' })
  t.mock.method(Math, 'random', () => 0.78)
  await advance(db, true)
  let reads = 0
  const query = db.query
  t.mock.method(db, 'query', async (sql: string, params: unknown[]) => {
    const result = await query(sql, params)
    if (sql.includes('last_seq AS seq')) reads++
    return result
  })
  const first = ask(),
    second = ask()
  await t.waitFor(() => assert.equal(reads, 2))
  assert.equal(calls, 1)
  await advance(db, true)
  const third = ask()
  await t.waitFor(() => assert.equal(calls, 2))
  gate.resolve()
  assert.deepEqual(
    await Promise.all(
      [first, second, third].map(async (result) => (await (await result).json()).answer),
    ),
    ['4/0', '4/0', '8/0'],
  )
  assert.equal((await (await ask()).json()).answer, '8/0')
  assert.equal(calls, 2)
  await advance(db, true)
  assert.equal((await (await ask()).json()).answer, '12/0')
  assert.equal(calls, 3)
  for (const [path, count] of [
    ['/auth/signup', 12],
    ['/auth/login', 15],
    ['/matches/demo/ask', 25],
  ] as const) {
    for (let i = 0; i < count; i++) assert.equal((await post(path)).status, 400)
    const limited = await post(path)
    assert.equal(limited.status, 429)
    assert.ok(limited.headers.has('retry-after'))
    assert.equal((await post(path, {}, '192.0.2.2')).status, 400)
  }
  const health = await fetch(url + '/health')
  assert.equal(health.status, 200)
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff')
  assert.match(health.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
})

test('the first viewer gets the latest idle balls in one live request', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  t.after(() => db.close())
  t.mock.method(Math, 'random', () => 0.78)
  let watching = false
  let calls = 0
  const model = createModel(
    { GEMINI_API_KEY: 'test' },
    async (_, init) => {
      calls++
      const input = JSON.parse(JSON.parse(String(init?.body)).contents[0].parts[0].text)
      return gemini(
        JSON.stringify(
          Object.fromEntries(
            Object.entries(input).map(([key, facts]) => [
              key,
              (facts as { batter: string }).batter + ' scores four.',
            ]),
          ),
        ),
      )
    },
    { hosted: true },
  )
  const worker = withInsights(
    db,
    () => {},
    model,
    () => watching,
  )
  for (let i = 0; i < 10; i++) await advance(db, true, worker.publish)
  assert.equal(calls, 0)
  watching = true
  await advance(db, true, worker.publish)
  assert.equal(calls, 1)
  await worker.drain()
  const balls = await readBalls(db, 'demo', 0, 11)
  assert.deepEqual(
    balls.filter((b) => b.provider).map((b) => b.seq),
    [6, 7, 8, 9, 10, 11],
  )
})
