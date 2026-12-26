import { PGlite } from '@electric-sql/pglite'
import { access, cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Only these queries are available. Never print password or session hashes.
const views = {
  users: 'SELECT name, email, role, created_at FROM users ORDER BY created_at DESC',
  sessions: `SELECT u.name, s.expires_at, s.expires_at > now() AS unexpired
             FROM sessions s JOIN users u ON u.id = s.user_id ORDER BY s.expires_at DESC`,
  matches: 'SELECT id, name, status, last_seq FROM matches ORDER BY id',
  balls: `SELECT match_id, seq, innings, over_no, ball_no, batter, bowler, outcome, commentary_provider,
          CASE WHEN commentary_provider IS NOT NULL THEN commentary END AS commentary
          FROM balls ORDER BY delivered_at DESC`,
  summaries: `SELECT match_id, innings, summary::text FROM innings_summaries
              WHERE summary->>'provider' IS NOT NULL ORDER BY innings DESC`,
  predictions: `SELECT match_id, innings, over_no, user_id, bucket, event_pick, event_hit, actual_runs, points, voided
                FROM predictions ORDER BY innings DESC, over_no DESC`,
  chat: 'SELECT match_id, user_id, body, sent_at FROM chat ORDER BY id DESC',
}

async function inspect() {
  const table = process.argv[2]
  if (table && !Object.hasOwn(views, table)) {
    throw Error('Choose a table: ' + Object.keys(views).join(', '))
  }
  const source = process.env.PGLITE_DIR || '.data/postgres'
  if (process.env.DATABASE_URL || source === 'memory://') {
    throw Error('This command only inspects local, file-backed PGlite databases.')
  }
  await access(join(source, 'PG_VERSION')).catch(() => {
    throw Error('Start the app with npm run dev to create the local database first.')
  })

  // PGlite expects one owner per data directory. Never open the live files twice.
  const copy = await mkdtemp(join(tmpdir(), 'krikbuzz-inspect-'))
  try {
    await cp(source, copy, { recursive: true })
    const db = new PGlite(copy)
    try {
      console.log('Local database copy • ' + source)
      if (table) {
        const sql = views[table as keyof typeof views]
        const { rows } = await db.query(sql + ' LIMIT 25')
        console.log(table + (rows.length ? ' • up to 25 rows' : ' • empty'))
        if (rows.length) console.table(rows)
      } else {
        const counts = Object.keys(views).map(
          (name) => `SELECT '${name}' AS table_name, count(*)::int AS rows FROM ${name}`,
        )
        console.table((await db.query(counts.join(' UNION ALL '))).rows)
        console.log('Inspect a table with npm run db -- users')
      }
    } finally {
      await db.close()
    }
  } finally {
    await rm(copy, { recursive: true, force: true })
  }
}

inspect().catch((error) => {
  console.error('Could not read the local database.', error.message)
  process.exitCode = 1
})
