import { readFile } from 'node:fs/promises'
import { opening } from './simulator.ts'
import { pointsFor, type Ball, type Rank, type Prediction, type Chat } from '../shared/cricket.ts'

export type Query = <T = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<T[]>
export type Database = {
  query: Query
  transaction: <T>(fn: (query: Query) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}

export async function connect(url?: string, dir?: string): Promise<Database> {
  if (url) {
    const { Pool } = await import('pg')
    const pool = new Pool({ connectionString: url })
    pool.on('error', (err) => console.error(err.message))
    return {
      query: async (sql, args) => (await pool.query(sql, args)).rows,
      transaction: async (fn) => {
        const client = await pool.connect()
        try {
          await client.query('BEGIN')
          const result = await fn(async (sql, args) => (await client.query(sql, args)).rows)
          await client.query('COMMIT')
          return result
        } catch (e) {
          await client.query('ROLLBACK')
          throw e
        } finally {
          client.release()
        }
      },
      close: () => pool.end(),
    }
  }
  const { PGlite } = await import('@electric-sql/pglite')
  const db = new PGlite(dir)
  return {
    query: async <T>(sql: string, args?: unknown[]) => (await db.query<T>(sql, args)).rows,
    transaction: (fn) =>
      db.transaction((tx) =>
        fn(async <T>(sql: string, args?: unknown[]) => (await tx.query<T>(sql, args)).rows),
      ),
    close: () => db.close(),
  }
}

export async function init(db: Database) {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  await db.transaction(async (q) => {
    if (process.env.DATABASE_URL) await q('SELECT pg_advisory_xact_lock(71402)')
    for (const statement of sql.split(';')) if (statement.trim()) await q(statement)
    const added = await q(
      "INSERT INTO matches(id) VALUES ('demo') ON CONFLICT DO NOTHING RETURNING id",
    )
    if (added.length) for (const ball of opening()) await save(q, ball)
  })
}

export async function latest(q: Query): Promise<Ball> {
  const [row] = await q<{ data: Ball }>(
    "SELECT data FROM balls WHERE match='demo' ORDER BY seq DESC LIMIT 1",
  )
  return row.data
}

export async function history(q: Query, since: number, limit?: number) {
  const rows = await q<{ data: Ball }>(
    "SELECT data FROM balls WHERE match='demo' AND seq>$1 ORDER BY seq LIMIT $2",
    [since, limit ?? null],
  )
  return rows.map((r) => r.data)
}

export async function save(q: Query, b: Ball) {
  await q("INSERT INTO balls VALUES('demo',$1,$2,$3)", [b.seq, b.innings, JSON.stringify(b)])
  await q(
    "UPDATE matches SET seq=$1,due=clock_timestamp()+interval '2.4 seconds' WHERE id='demo'",
    [b.seq],
  )
  if ((b.legal && b.ball === 6) || b.score.finished) {
    const guesses = await q<Prediction & { fan: string }>(
      "SELECT fan,bucket FROM predictions WHERE match='demo' AND innings=$1 AND over_no=$2",
      [b.innings, b.over],
    )
    for (const g of guesses)
      await q(
        "UPDATE predictions SET points=$1 WHERE match='demo' AND innings=$2 AND over_no=$3 AND fan=$4",
        [pointsFor(g.bucket, b.score.overRuns), b.innings, b.over, g.fan],
      )
    if (b.score.finished)
      await q("DELETE FROM predictions WHERE match='demo' AND innings=$1 AND points IS NULL", [
        b.innings,
      ])
    return guesses.length > 0
  }
  return false
}

export function leaderboard(q: Query) {
  return q<Rank>(`SELECT u.id,u.name,sum(points)::int AS points,count(*)::int AS played,
    count(*) FILTER (WHERE points=10)::int AS correct FROM predictions p JOIN users u ON u.id=p.fan
    WHERE match='demo' AND points IS NOT NULL GROUP BY u.id
    ORDER BY points DESC, correct DESC, u.name,u.id LIMIT 100`)
}
export const chatFields =
  'c.id,u.name,c.body AS text, floor(extract(epoch FROM c.sent)*1000)::float8 AS time'
export async function recentChat(q: Query) {
  return (
    await q<Chat>(
      `SELECT ${chatFields} FROM chat c JOIN users u ON u.id=c.fan WHERE match='demo' ORDER BY c.id DESC LIMIT 60`,
    )
  ).reverse()
}
