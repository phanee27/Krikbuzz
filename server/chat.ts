import { Router } from 'express'
import { chatLimit, historyLimit, type ChatMessage } from '../shared/chat.ts'
import { HttpError, requireUser } from './auth.ts'
import type { Database } from './db/database.ts'
import type { Moderator } from './moderation.ts'
import type { Publish } from './simulator.ts'

const fields = `id, match_id AS "matchId", user_id AS "userId", body AS text,
  floor(extract(epoch FROM sent_at) * 1000)::float8 AS time`

async function checkLimit(query: Database['query'], match: string, fan: string) {
  const rows = await query(
    `SELECT 1 FROM chat WHERE match_id = $1 AND user_id = $2
       AND sent_at > statement_timestamp() - interval '10 seconds' LIMIT 1 OFFSET 4`,
    [match, fan],
  )
  if (rows.length) throw new HttpError(429, 'Five messages per 10 seconds. Try again shortly.')
}

export function chatRoutes(db: Database, moderate: Moderator, publish?: Publish) {
  const router = Router()
  const pending = new Map<string, number>()

  router
    .route('/:id/chat')
    .all(async (req, _res, next) => {
      const [match] = await db.query('SELECT id FROM matches WHERE id = $1', [req.params.id])
      if (!match) throw new HttpError(404, 'Unknown match.')
      next()
    })
    .get(async (req, res) => {
      const messages = await db.query<ChatMessage>(
        `SELECT recent.*, u.name FROM
          (SELECT ${fields} FROM chat WHERE match_id = $1 ORDER BY id DESC LIMIT $2) recent
         JOIN users u ON u.id = recent."userId" ORDER BY recent.id`,
        [req.params.id, historyLimit],
      )
      res.json({ messages })
    })
    .post(async (req, res) => {
      const user = await requireUser(db, req)
      const match = req.params.id
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : ''
      if (
        !text ||
        Array.from(text).length > chatLimit ||
        /[\p{Cc}]/u.test(text) ||
        !text.isWellFormed()
      ) {
        throw new HttpError(400, 'Write a single line of up to 280 characters.')
      }

      // Bound simultaneous model calls per fan without holding a database connection.
      const count = pending.get(user.id) ?? 0
      if (count >= 5) throw new HttpError(429, 'Too many messages in progress. Try again shortly.')
      pending.set(user.id, count + 1)
      try {
        await checkLimit(db.query, match, user.id)
        if (!(await moderate(text)))
          throw new HttpError(422, 'Keep it respectful. Please rephrase your message.')

        const message = await db.transaction(async (tx) => {
          // Two moderated messages may finish together. Serialize only the final check and insert.
          await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id])
          await checkLimit(tx.query, match, user.id)
          const [row] = await tx.query<Omit<ChatMessage, 'name'>>(
            `INSERT INTO chat (match_id, user_id, body) VALUES ($1, $2, $3) RETURNING ${fields}`,
            [match, user.id, text],
          )
          return { ...row, name: user.name }
        })
        publish?.({ type: 'chat', message })
        res.status(201).json({ message })
      } finally {
        const left = pending.get(user.id)! - 1
        if (left) pending.set(user.id, left)
        else pending.delete(user.id)
      }
    })
  return router
}
