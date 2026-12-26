import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createApp } from '../server/app.ts'
import { openDatabase } from '../server/db/database.ts'
import { createHub } from '../server/hub.ts'
import { advance } from '../server/simulator.ts'
import { playBall } from '../server/cricket.ts'
import { settleOver } from '../server/predictions.ts'
import {
  buckets,
  eventsInOver,
  nextOver,
  pointsFor,
  type LeaderboardEvent,
} from '../shared/predictions.ts'
import type { Outcome, Score } from '../shared/cricket.ts'

test('bucket cutoffs award exact, adjacent and distant picks', () => {
  for (const runs of [0, 5, 6, 10, 11, 36]) {
    const expected = runs <= 5 ? [10, 3, 0] : runs <= 10 ? [3, 10, 3] : [0, 3, 10]
    assert.deepEqual(
      buckets.map((bucket) => pointsFor(bucket, runs)),
      expected,
    )
  }
})

test('counts events once per over, with a free hit only when a legal ball follows a no-ball', () => {
  assert.deepEqual(eventsInOver(['Nb']), ['no-ball'])
  assert.deepEqual(eventsInOver(['Nb', 'Wd', 'Nb']), ['no-ball', 'wide'])
  assert.deepEqual(eventsInOver(['Nb', 'Wd', 'Nb', '6', '4', 'W', 'W']).sort(), [
    'four',
    'free-hit',
    'no-ball',
    'six',
    'wicket',
    'wide',
  ])
  assert.deepEqual(eventsInOver(['1', '0', '2', '3']), [])
})

test('the next target counts actual overs, including an opening extra and the next innings', () => {
  assert.deepEqual(nextOver(null), { innings: 1, over: 1 })
  let s = playBall(null, 'Wd').score
  assert.deepEqual(nextOver(s), { innings: 1, over: 2 })
  for (let i = 0; i < 6; i++) s = playBall(s, '0').score
  assert.deepEqual(nextOver(s), { innings: 1, over: 2 })
  for (let i = 6; i < 115; i++) s = playBall(s, '0').score
  assert.deepEqual(nextOver(s), { innings: 2, over: 1 })
})

test('predictions, settlements and live rankings', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  const hub = createHub(db)
  const server = createServer(createApp(db, hub.publish))
  hub.attach(server)
  server.listen(0, '127.0.0.1')
  t.after(async () => {
    hub.close()
    server.close()
    await db.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const base = '127.0.0.1:' + address.port
  const api = 'http://' + base + '/api'
  const url = api + '/matches/demo'
  const socket = new WebSocket('ws://' + base + '/ws?matchId=demo&since=0')
  const rankings: LeaderboardEvent[] = []
  socket.on('message', (data) => {
    const event = JSON.parse(data.toString())
    if (event.type === 'leaderboard') rankings.push(event)
  })
  await once(socket, 'open')
  async function signup(name: string) {
    const response = await fetch(api + '/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email: name + '@example.com', password: crypto.randomUUID() }),
    })
    return (await response.json()).token as string
  }
  const [a, b, c] = await Promise.all(['Alex', 'Bea', 'Chen'].map(signup))
  function predict(token: string, bucket: string, over = 1, innings = 1, event?: string) {
    return fetch(url + '/predictions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ innings, over, bucket, event }),
    })
  }
  async function mine(token: string) {
    const response = await fetch(url + '/predictions', {
      headers: { Authorization: 'Bearer ' + token },
    })
    return (await response.json()).predictions
  }
  const leaders = async () => (await (await fetch(url + '/leaderboard')).json()).leaderboard
  // Drive deterministic deliveries through the real transaction, including its publish callback.
  const roll = t.mock.method(Math, 'random', () => 0)
  async function deliver(outcome: Outcome) {
    const draws: Partial<Record<Outcome, number>> = {
      Wd: 0.92,
      Nb: 0.94,
      '0': 0.1,
      W: 0.99,
      '4': 0.8,
      '6': 0.88,
    }
    roll.mock.mockImplementation(() => draws[outcome]!)
    const result = await advance(db, true, hub.publish)
    assert.equal(result.ball?.outcome, outcome)
    return result.score as Score
  }
  await t.test('rejects invalid submissions and concurrent duplicates', async () => {
    assert.equal((await predict('bad', '6-10')).status, 401)
    assert.equal((await predict(a, '8')).status, 400)
    assert.equal((await predict(a, '0-5', 1, 1, 'unknown')).status, 400)
    assert.equal((await predict(a, '0-5', 2)).status, 409)
    const requests = await Promise.all([predict(a, '0-5'), predict(a, '0-5')])
    assert.deepEqual(requests.map((r) => r.status).sort(), [201, 409])
    assert.equal((await predict(b, '6-10', 1, 1, 'wide')).status, 201)
    assert.equal((await predict(b, '6-10', 1, 1, 'four')).status, 409)
    assert.equal((await mine(b))[0].event, 'wide')
    assert.equal((await predict(c, '11+', 1, 1, 'wicket')).status, 201)
    assert.deepEqual(await leaders(), [])
  })

  await t.test('locks on a wide, counts extras and publishes only on settlement', async () => {
    await deliver('Wd')
    const late = await predict(await signup('Drew'), '6-10')
    assert.equal(late.status, 409)
    assert.match((await late.json()).error, /next over/)
    await deliver('4')
    for (let i = 0; i < 4; i++) await deliver('0')
    await deliver('Wd')
    assert.equal((await mine(b))[0].points, null)
    assert.equal((await mine(b))[0].eventHit, null)
    assert.deepEqual(await leaders(), [])
    // If scoring fails, PostgreSQL must also roll back the sixth legal ball.
    await db.query('ALTER TABLE predictions ADD CONSTRAINT reject_scores CHECK(points IS NULL)')
    await assert.rejects(deliver('0'), { code: '23514' })
    const [before] = await db.query("SELECT last_seq FROM matches WHERE id='demo'")
    assert.equal(before.last_seq, 7)
    assert.equal(rankings.length, 0)
    await db.query('ALTER TABLE predictions DROP CONSTRAINT reject_scores')
    const score = await deliver('0')
    assert.equal(score.overRuns, 6)
    assert.equal((await mine(a))[0].eventHit, null)
    assert.equal((await mine(b))[0].eventHit, true)
    assert.equal((await mine(c))[0].eventHit, false)
    await t.waitFor(() => assert.ok(rankings.length === 1))
    const board = await leaders()
    assert.deepEqual(rankings[0].leaderboard, board)
    assert.equal(board[0].name, 'Bea')
    assert.deepEqual(
      board.map((row: { points: number }) => row.points),
      [10, 3, 3],
    )
    assert.deepEqual(Object.keys(board[0]).sort(), [
      'correct',
      'name',
      'played',
      'points',
      'rank',
      'userId',
    ])
    assert.equal(await db.transaction((tx) => settleOver(tx.query, score)), false)
    assert.deepEqual(await leaders(), board)
  })

  await t.test(
    'includes zero-point results, keeps histories private, cancels an unplayed over',
    async () => {
      assert.equal((await predict(a, '0-5', 2)).status, 201)
      await deliver('6')
      await deliver('6')
      for (let i = 0; i < 4; i++) await deliver('W')
      assert.equal((await mine(a))[0].points, 0)
      assert.equal((await mine(b)).length, 1)
      assert.equal((await predict(b, '0-5', 3)).status, 201)
      await deliver('W')
      assert.equal((await predict(a, '6-10', 4, 1, 'wide')).status, 201)
      for (let i = 0; i < 5; i++) await deliver('W')
      const [voided] = await mine(a)
      assert.equal(voided.voided, true)
      assert.equal(voided.points, null)
      assert.equal(voided.eventHit, null)
      assert.equal((await leaders())[0].points, 20)
      assert.equal((await predict(a, '6-10', 1, 2, 'free-hit')).status, 201)
      assert.equal((await predict(b, '11+', 1, 2, 'no-ball')).status, 201)
      await deliver('6')
      await deliver('6')
      await deliver('6')
      await deliver('Nb')
      const [result] = await mine(a)
      assert.equal(result.actualRuns, 19)
      assert.equal(result.points, 3)
      assert.equal(result.eventHit, false)
      assert.equal((await mine(b))[0].eventHit, true)
      assert.equal((await predict(a, '6-10', 1, 3)).status, 201)
    },
  )
})
