import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../server/app.ts'
import { playBall } from '../server/cricket.ts'
import { openDatabase } from '../server/db/database.ts'
import { advance } from '../server/simulator.ts'
import type { Ball, Score } from '../shared/cricket.ts'

test('simulator storage and delivery replay', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'krikbuzz-simulator-'))
  let db = await openDatabase(undefined, directory)
  t.after(async () => {
    await db.close()
    await rm(directory, { recursive: true, force: true })
  })

  await t.test('competing timers commit just one due ball', async () => {
    const results = await Promise.all([advance(db), advance(db)])
    assert.deepEqual(
      results.flatMap((result) => (result.ball ? [result.ball.seq] : [])),
      [1],
    )
  })

  await t.test('a failed score update rolls back the delivery too', async () => {
    await db.query('ALTER TABLE matches ADD CONSTRAINT fail_test CHECK (last_seq < 2)')
    await assert.rejects(advance(db, true), { code: '23514' })
    const [row] = await db.query(
      'SELECT last_seq, (SELECT count(*)::int FROM balls) AS total FROM matches',
    )
    assert.deepEqual(row, { last_seq: 1, total: 1 })
    await db.query('ALTER TABLE matches DROP CONSTRAINT fail_test')
  })

  await t.test('concurrent manual deliveries receive consecutive sequence numbers', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => advance(db, true)))
    assert.deepEqual(results.map((r) => r.ball!.seq).sort(), [2, 3, 4, 5, 6, 7])
  })

  const last = await advance(db, true)
  await db.close()
  db = await openDatabase(undefined, directory)
  const server = createApp(db).listen(0, '127.0.0.1')
  t.after(() => {
    server.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}/api/matches`
  const history = async (since: number): Promise<Ball[]> => {
    const response = await fetch(url + '/demo/balls?since=' + since)
    assert.equal(response.status, 200)
    return (await response.json()).balls
  }

  await t.test('restart restores the exact score and uses an exclusive since cursor', async () => {
    const { matches } = await (await fetch(url)).json()
    assert.equal(matches[0].status, 'live')
    assert.equal(matches[0].seq, 8)
    assert.deepEqual(matches[0].score, last.score)
    assert.deepEqual(await history(7), [last.ball])
    assert.deepEqual(await history(8), [])
    assert.deepEqual(await history(1000), [])
    const next = await advance(db, true)
    assert.equal(next.ball!.seq, 9)
    assert.deepEqual(next.score, playBall(last.score!, next.ball!.outcome).score)
  })

  await t.test('returns all pages in order and reconstructs the current score', async () => {
    // More than the 256-row page size and at least two full innings.
    for (let seq = 10; seq <= 270; seq++) await advance(db, true)
    const balls = await history(0)
    assert.equal(balls.length, 270)
    let score: Score | null = null
    for (const [index, event] of balls.entries()) {
      assert.equal(event.type, 'ball')
      assert.equal(event.seq, index + 1)
      const step = playBall(score, event.outcome)
      assert.equal(event.batter, step.delivery.batter)
      assert.equal(event.ball, step.delivery.ball)
      assert.equal(event.innings, step.delivery.innings)
      score = step.score
    }
    const { matches } = await (await fetch(url)).json()
    assert.deepEqual(matches[0].score, score)
    assert.deepEqual(await history(255), balls.slice(255))
  })

  await t.test('unknown matches and malformed cursors have explicit errors', async () => {
    assert.equal((await fetch(url + '/unknown/balls')).status, 404)
    for (const input of ['-1', '2.5', 'abc', '2&since=5', '99999999999999999']) {
      assert.equal((await fetch(url + '/demo/balls?since=' + input)).status, 400)
    }
  })
})
