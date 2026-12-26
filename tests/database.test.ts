import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openDatabase } from '../server/db/database.ts'

test('PostgreSQL storage', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'krikbuzz-test-'))
  let db = await openDatabase(undefined, directory)
  t.after(async () => {
    await db.close()
    await rm(directory, { recursive: true, force: true })
  })

  const [fan] = await db.query(
    "INSERT INTO users (email, name, password_hash) VALUES ('fan@example.com', 'Fan', 'test-hash') RETURNING id, role",
  )

  await t.test('new accounts are fans and email uniqueness ignores case', async () => {
    assert.equal(fan.role, 'fan')
    await assert.rejects(
      db.query(
        "INSERT INTO users (email, name, password_hash) VALUES ('FAN@example.com', 'Other', 'test-hash')",
      ),
      { code: '23505' },
    )
    await assert.rejects(db.query("UPDATE users SET role = 'owner'"), { code: '23514' })
  })

  const insertBall = `INSERT INTO balls (match_id, seq, innings, over_no, ball_no, batter, bowler, outcome)
    VALUES ('demo', $1, 1, 1, 1, 'Batter', 'Bowler', $2)`

  await t.test(
    'wides and legal deliveries can share a ball number but never a sequence',
    async () => {
      await db.transaction(async (tx) => {
        await tx.query(insertBall, [1, 'Wd'])
        await tx.query(insertBall, [2, '4'])
        await tx.query("UPDATE matches SET last_seq = 2, status = 'live' WHERE id = 'demo'")
      })
      await assert.rejects(db.query(insertBall, [2, '0']), { code: '23505' })
    },
  )

  await t.test('a failed write rolls back the score update', async () => {
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.query("UPDATE matches SET last_seq = 3 WHERE id = 'demo'")
        await tx.query(insertBall, [3, 'invalid'])
      }),
      { code: '23514' },
    )
    const [match] = await db.query("SELECT last_seq FROM matches WHERE id = 'demo'")
    assert.equal(match.last_seq, 2)
  })

  await t.test('only one valid prediction per fan per over', async () => {
    const predict = `INSERT INTO predictions (match_id, innings, over_no, user_id, bucket)
      VALUES ('demo', 1, $1, $2, $3)`
    await db.query(predict, [2, fan.id, '0-5'])
    await assert.rejects(db.query(predict, [2, fan.id, '11+']), { code: '23505' })
    await assert.rejects(db.query(predict, [3, fan.id, '7']), { code: '23514' })
    await db.query(predict, [3, fan.id, '6-10'])
  })

  await t.test('chat requires an existing match and user', async () => {
    const chat = 'INSERT INTO chat (match_id, user_id, body) VALUES ($1, $2, $3)'
    await assert.rejects(db.query(chat, ['missing', fan.id, 'Hello']), { code: '23503' })
    await assert.rejects(db.query(chat, ['demo', crypto.randomUUID(), 'Hello']), { code: '23503' })
    await db.query(chat, ['demo', fan.id, 'Hello'])
  })

  await t.test(
    'restart keeps progress, delivery history and chat without duplicating demo',
    async () => {
      await db.close()
      db = await openDatabase(undefined, directory)
      assert.deepEqual(await db.query('SELECT id, last_seq FROM matches'), [
        { id: 'demo', last_seq: 2 },
      ])
      assert.deepEqual(
        await db.query(
          'SELECT seq, outcome FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq',
          ['demo', 1],
        ),
        [{ seq: 2, outcome: '4' }],
      )
      assert.deepEqual(await db.query('SELECT body FROM chat'), [{ body: 'Hello' }])
    },
  )
})
