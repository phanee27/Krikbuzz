import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { playBall } from '../server/cricket.ts'
import { openDatabase } from '../server/db/database.ts'
import { withInsights, inningsSummary } from '../server/insights.ts'
import { createModel } from '../server/model.ts'
import { moderatorFor } from '../server/moderation.ts'
import { answerQuestion } from '../server/questions.ts'
import { runtime } from '../server/runtime.ts'
import { advance, readBalls, type Publish } from '../server/simulator.ts'

const env = { GEMINI_API_KEY: 'google-test', GROQ_API_KEY: 'groq-test' }
const score = playBall(null, '4').score
const ask = (generate: ReturnType<typeof createModel>) =>
  answerQuestion('Who is the top scorer?', score, 1, generate)
const gemini = (text: string) =>
  Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
const groq = (content: string) =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
const local = (content: string) => Response.json({ message: { content } })
const answer = 'Rohit Sharma leads on [runs] runs.'

test('Gemini, Groq and Ollama use separate credentials and validate every draft', async () => {
  const calls: { host: string; google: string | null; auth: string | null }[] = []
  let primary = true
  let invalid = false
  const model = createModel(env, async (url, init) => {
    const host = new URL(String(url)).hostname
    const headers = new Headers(init?.headers)
    calls.push({ host, google: headers.get('x-goog-api-key'), auth: headers.get('authorization') })
    if (host.includes('googleapis')) return gemini(primary ? answer : 'Rohit Sharma has 900 runs.')
    if (host === 'api.groq.com') return groq(invalid ? 'Rohit Sharma scored 800.' : answer)
    return local(answer)
  })
  assert.equal((await ask(model)).provider, 'Gemini')
  assert.equal(calls.length, 1)
  primary = false
  const result = await ask(model)
  assert.equal(result.provider, 'Groq')
  assert.equal(result.answer, 'Rohit Sharma leads on 4 runs.')
  invalid = true
  assert.equal((await ask(model)).provider, 'Ollama')
  assert.deepEqual(calls.slice(-3), [
    { host: 'generativelanguage.googleapis.com', google: 'google-test', auth: null },
    { host: 'api.groq.com', google: null, auth: 'Bearer groq-test' },
    { host: '127.0.0.1', google: null, auth: null },
  ])
})

test('independent quotas honor Gemini retry metadata and Groq Retry-After', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  let google = 0,
    groqCalls = 0
  const model = createModel({ ...env, GROQ_120B_FALLBACK: 'false' }, async (url) => {
    const host = new URL(String(url)).hostname
    if (host.includes('googleapis')) {
      if (++google === 1)
        return Response.json({ error: { details: [{ retryDelay: '8418s' }] } }, { status: 429 })
      return gemini(answer)
    }
    if (host === 'api.groq.com') {
      if (++groqCalls === 1)
        return new Response(null, { status: 429, headers: { 'Retry-After': '6' } })
      return groq(answer)
    }
    return local(answer)
  })
  assert.equal((await ask(model)).provider, 'Ollama')
  assert.equal((await ask(model)).provider, 'Ollama')
  assert.equal(groqCalls, 1)
  t.mock.timers.tick(6000)
  assert.equal((await ask(model)).provider, 'Groq')
  t.mock.timers.tick(60000)
  assert.equal((await ask(model)).provider, 'Groq')
  assert.equal(google, 1)
  t.mock.timers.tick(8352000)
  assert.equal((await ask(model)).provider, 'Gemini')
})

test('hosted Groq works without local Ollama, and local-only mode never calls the cloud', async () => {
  assert.ok(
    runtime({ GROQ_API_KEY: 'test', DATABASE_URL: 'postgres://example.invalid/app' }, ['--hosted'])
      .hosted,
  )
  const hosts: string[] = []
  const request = async (url: Parameters<typeof fetch>[0]) => {
    const host = new URL(String(url)).hostname
    hosts.push(host)
    return host === 'api.groq.com' ? groq(answer) : local(answer)
  }
  const hosted = createModel({ GROQ_API_KEY: 'test', GROQ_DAILY_LIMIT: '1' }, request, {
    hosted: true,
  })
  assert.equal((await ask(hosted)).provider, 'Groq')
  await assert.rejects(ask(hosted), { status: 503 })
  assert.equal(
    (await ask(createModel({ ...env, AI_PROVIDER: 'ollama' }, request))).provider,
    'Ollama',
  )
  assert.deepEqual(hosts, ['api.groq.com', '127.0.0.1'])
})

test('moderation decisions and provider safety blocks end the chain', async () => {
  const hosts: string[] = []
  let blocked = false
  const model = createModel(env, async (url) => {
    const host = new URL(String(url)).hostname
    hosts.push(host)
    if (host.includes('googleapis'))
      return blocked
        ? Response.json({ promptFeedback: { blockReason: 'SAFETY' } })
        : new Response(null, { status: 502 })
    return hosts.length === 2
      ? groq('{"verdict":"block"}')
      : Response.json({ choices: [{ finish_reason: 'content_filter' }] })
  })
  const check = moderatorFor(model)
  assert.equal(await check('Test comment'), false)
  assert.equal(await check('Another message'), false)
  blocked = true
  assert.equal(await check('Third message'), false)
  assert.equal(hosts.length, 5)
  assert.ok(!hosts.includes('127.0.0.1'))
})

test('Groq strict schemas cover chat moderation and three grounded recap fields', async () => {
  const formats: any[] = []
  const model = createModel({ GROQ_API_KEY: 'test' }, async (_, init) => {
    const body = JSON.parse(String(init?.body))
    formats.push(body.response_format.json_schema)
    if (formats.length === 1) return groq('{"verdict":"allow"}')
    return groq(
      JSON.stringify({
        batting: 'Rohit Sharma scored [runs] runs.',
        bowling: 'Josh Hazlewood took [figures].',
        outcome: 'Australia need [target] to win.',
      }),
    )
  })
  assert.equal(await moderatorFor(model)('Great shot!'), true)
  let innings = score
  for (let i = 0; i < 10; i++) innings = playBall(innings, 'W').score
  const recap = await inningsSummary(innings, model)
  assert.equal(recap?.provider, 'Groq')
  assert.equal(recap?.highlights[2], 'Australia need 5 to win.')
  assert.ok(formats.every((f) => f.strict && f.schema.additionalProperties === false))
  assert.deepEqual(formats[0].schema.properties.verdict.enum, ['allow', 'block'])
  assert.deepEqual(formats[1].schema.required, ['batting', 'bowling', 'outcome'])
})

test('upgrade the two-provider database and persist a four-ball live Groq group across restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'krikbuzz-groq-'))
  let db = await openDatabase(undefined, directory)
  t.after(async () => {
    await db.close()
    await rm(directory, { recursive: true, force: true })
  })
  await db.query('ALTER TABLE balls DROP CONSTRAINT balls_commentary_provider_v2_check')
  await db.query(
    "ALTER TABLE balls ADD CONSTRAINT balls_commentary_provider_check CHECK (commentary_provider IN ('Gemini','Ollama'))",
  )
  t.mock.method(Math, 'random', () => 0.78)
  await advance(db, true)
  await db.query(
    "UPDATE balls SET commentary='Original line',commentary_provider='Gemini',commentary_due_at=NULL",
  )
  await db.close()
  db = await openDatabase(undefined, directory)
  const requests: object[] = []
  const model = createModel({ GROQ_API_KEY: 'test' }, async (_, init) => {
    const body = JSON.parse(String(init?.body))
    const input = JSON.parse(body.messages[1].content)
    requests.push(input)
    return groq(
      JSON.stringify(
        Object.fromEntries(Object.keys(input).map((key) => [key, 'Rohit Sharma hits four.'])),
      ),
    )
  })
  const events: Parameters<Publish>[0][] = []
  const worker = withInsights(
    db,
    (e) => events.push(e),
    model,
    () => true,
  )
  for (let i = 0; i < 3; i++) await advance(db, true, worker.publish)
  assert.equal(requests.length, 0)
  assert.deepEqual(
    events.map((e) => e.type),
    ['ball', 'ball', 'ball'],
  )
  await advance(db, true, worker.publish)
  await worker.drain()
  assert.equal(requests.length, 1)
  assert.equal(Object.keys(requests[0]).length, 4)
  assert.equal(events.filter((e) => e.type === 'commentary').length, 4)
  await assert.rejects(db.query("UPDATE balls SET commentary_provider='Other'"), { code: '23514' })
  await db.close()
  db = await openDatabase(undefined, directory)
  const balls = await readBalls(db, 'demo', 0, 5)
  assert.equal(balls[0].commentary, 'Original line')
  assert.deepEqual(
    balls.map((b) => b.provider),
    ['Gemini', 'Groq', 'Groq', 'Groq', 'Groq'],
  )
})

test('Groq echo is resolved once and only with the stored value', async () => {
  const model = (value: string) =>
    createModel(
      { GROQ_API_KEY: 'test' },
      async () => groq('Rohit Sharma leads with [runs]' + value + ' runs.'),
      { hosted: true },
    )
  assert.equal((await ask(model('4'))).answer, 'Rohit Sharma leads with 4 runs.')
  for (const wrong of ['40', '5', '4/0', '4.2', ' 99', '4 [runs]']) {
    await assert.rejects(ask(model(wrong)), { status: 503 })
  }
})

test('Groq background traffic leaves space for questions and moderation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  let calls = 0
  const model = createModel(
    { GROQ_API_KEY: 'test' },
    async (_, init) => {
      calls++
      const body = JSON.parse(String(init?.body))
      if (body.response_format) return groq('{"verdict":"allow"}')
      return groq(answer)
    },
    { hosted: true },
  )
  const comment = () => model('Comment', 'ball', { commentary: null })
  for (let i = 0; i < 6; i++) await comment()
  assert.equal(model.batchSize?.(true), 0)
  await assert.rejects(comment(), /unavailable/)
  assert.equal(calls, 6)
  assert.equal((await ask(model)).provider, 'Groq')
  assert.equal(await moderatorFor(model)('Great!'), true)
  await ask(model)
  await ask(model)
  await assert.rejects(ask(model), { status: 503 })
  assert.equal(calls, 10)
  t.mock.timers.tick(60000)
  assert.equal(model.batchSize?.(true), 6)
  assert.equal((await comment())?.provider, 'Groq')
})

test('low remaining Groq daily allowance routes background work to Ollama while Groq still answers', async () => {
  const model = createModel({ GROQ_API_KEY: 'test', GROQ_120B_FALLBACK: 'false' }, async (url) => {
    if (new URL(String(url)).hostname !== 'api.groq.com') return local('Rohit Sharma scored four.')
    const response = groq(answer)
    response.headers.set('x-ratelimit-remaining-requests', '10')
    return response
  })
  assert.equal((await ask(model)).provider, 'Groq')
  assert.equal((await model('Comment', 'ball', { commentary: null }))?.provider, 'Ollama')
  assert.equal((await ask(model)).provider, 'Groq')
})

test('Groq 120B handles 20B throttling, respects the combined cap and never bypasses a block', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const calls: string[] = []
  const model = createModel(
    { GROQ_API_KEY: 'test', GROQ_RPM: '3' },
    async (_, init) => {
      calls.push(JSON.parse(String(init?.body)).model)
      if (calls.length === 1)
        return new Response(null, { status: 429, headers: { 'Retry-After': '75.5' } })
      if (calls.length === 4)
        return Response.json({ choices: [{ finish_reason: 'content_filter' }] })
      return groq(answer)
    },
    { hosted: true },
  )
  assert.equal((await ask(model)).provider, 'Groq')
  assert.equal((await ask(model)).provider, 'Groq')
  await assert.rejects(ask(model), { status: 503 })
  t.mock.timers.tick(75500)
  await assert.rejects(ask(model), { status: 503 })
  assert.deepEqual(calls, [
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b',
  ])
})

test('daily reserve on 20B uses 120B for background only', async () => {
  const calls: string[] = []
  const model = createModel(
    { GROQ_API_KEY: 'test' },
    async (_, init) => {
      calls.push(JSON.parse(String(init?.body)).model)
      const response = groq(answer)
      response.headers.set('x-ratelimit-remaining-requests', '9')
      return response
    },
    { hosted: true },
  )
  await ask(model)
  await model('Comment', 'ball', { commentary: null })
  assert.equal(model.batchSize?.(true), 0)
  await ask(model)
  assert.deepEqual(calls, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'])
})
