import { mkdir, readFile } from 'node:fs/promises'
import type { QueryResultRow } from 'pg'

type Query = <Row extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[],
) => Promise<Row[]>

type Transaction = {
  query: Query
  exec: (script: string) => Promise<unknown>
}

export type Database = {
  query: Query
  transaction: <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}

async function localDatabase(directory: string): Promise<Database> {
  const { PGlite } = await import('@electric-sql/pglite')
  if (directory !== 'memory://') await mkdir(directory, { recursive: true })
  const pg = new PGlite(directory)
  return {
    query: async <Row>(sql: string, params?: unknown[]) => (await pg.query<Row>(sql, params)).rows,
    transaction: (work) =>
      pg.transaction((tx) =>
        work({
          query: async <Row>(sql: string, params?: unknown[]) =>
            (await tx.query<Row>(sql, params)).rows,
          exec: (script) => tx.exec(script),
        }),
      ),
    close: () => pg.close(),
  }
}

async function hostedDatabase(url: string): Promise<Database> {
  const { Pool } = await import('pg')
  const pool = new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 5000 })
  pool.on('error', (error) => console.error('Idle PostgreSQL connection failed:', error.message))
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows,
    async transaction(work) {
      // A transaction must use one connection from BEGIN to COMMIT.
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await work({
          query: async (sql, params) => (await client.query(sql, params)).rows,
          exec: (script) => client.query(script),
        })
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },
    close: () => pool.end(),
  }
}

export async function openDatabase(url?: string, directory = '.data/postgres') {
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  const db = url ? await hostedDatabase(url) : await localDatabase(directory)
  try {
    await db.transaction(async (tx) => {
      // Only one hosted server should initialize the schema at a time.
      if (url) await tx.query('SELECT pg_advisory_xact_lock(123410)')
      await tx.exec(schema)
    })
    return db
  } catch (error) {
    await db.close()
    throw error
  }
}
