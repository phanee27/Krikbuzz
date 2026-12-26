import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { Router } from 'express'
import * as webpush from 'web-push'
import { type PushSubscription, type VapidKeys } from 'web-push'
import type { LiveBall, Score } from '../shared/cricket.ts'
import { HttpError, requireUser } from './auth.ts'
import type { Database } from './db/database.ts'
import type { Publish } from './simulator.ts'

export async function pushKeys(): Promise<VapidKeys | null> {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, DATABASE_URL } = process.env
  if (publicKey && privateKey) return { publicKey, privateKey }
  if (publicKey || privateKey) throw Error('Set both VAPID keys for push notifications.')
  if (DATABASE_URL) return null
  if (process.env.PGLITE_DIR === 'memory://') return webpush.generateVAPIDKeys()
  const path = '.data/web-push.json'
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const pair = webpush.generateVAPIDKeys()
    await mkdir('.data', { recursive: true })
    await writeFile(path, JSON.stringify(pair), { flag: 'wx', mode: 0o600 })
    return pair
  }
}

// Only forward to browser push services. Never turn this API into an HTTP relay.
function subscription(body: unknown): PushSubscription {
  const { endpoint, keys } = (body ?? {}) as Partial<PushSubscription>
  const url = typeof endpoint === 'string' && endpoint.length <= 2048 && URL.parse(endpoint)
  const valid =
    url &&
    url.protocol === 'https:' &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.hash &&
    ((url.hostname === 'fcm.googleapis.com' && url.pathname.startsWith('/fcm/send/')) ||
      (url.hostname === 'updates.push.services.mozilla.com' &&
        url.pathname.startsWith('/wpush/')) ||
      url.hostname === 'web.push.apple.com' ||
      url.hostname.endsWith('.notify.windows.com'))
  if (
    !valid ||
    typeof keys?.auth !== 'string' ||
    typeof keys.p256dh !== 'string' ||
    !/^[\w-]{22}$/.test(keys.auth) ||
    !/^[\w-]{87}$/.test(keys.p256dh) ||
    Buffer.from(keys.p256dh, 'base64url')[0] !== 4
  )
    throw new HttpError(400, 'Invalid push subscription.')
  return { endpoint: url.href, keys: { auth: keys.auth, p256dh: keys.p256dh } }
}

type Recipient = { endpoint: string; auth: string; p256dh: string }
type Sender = (
  target: PushSubscription,
  payload: string,
  options: webpush.RequestOptions,
) => Promise<unknown>

export function createAlerts(
  db: Database,
  keys: VapidKeys | null,
  send: Sender = webpush.sendNotification,
) {
  const routes = Router()
  routes.get('/demo/alerts', (_req, res) => res.json({ publicKey: keys?.publicKey ?? null }))

  routes.post('/demo/alerts/status', async (req, res) => {
    const { endpoint, keys: device } = subscription(req.body?.subscription)
    const [row] = await db.query('SELECT game FROM wicket_alerts WHERE endpoint=$1 AND auth=$2', [
      endpoint,
      device.auth,
    ])
    res.json({ game: row?.game ?? null })
  })

  routes.post('/demo/alerts', async (req, res) => {
    if (!keys) throw new HttpError(503, 'Wicket alerts are unavailable on this server.')
    const user = await requireUser(db, req)
    const { endpoint, keys: device } = subscription(req.body?.subscription)
    const game = req.body.game
    await db.transaction(async (tx) => {
      const [match] = await tx.query<{ score: Score | null }>(
        "SELECT score FROM matches WHERE id='demo' FOR SHARE",
      )
      const score = match.score
      if (!score || score.result || Math.ceil(score.innings / 2) !== game)
        throw new HttpError(409, 'This game has ended. Try again in the next game.')
      await tx.query(
        `INSERT INTO wicket_alerts (endpoint,match_id,user_id,game,p256dh,auth)
        VALUES ($1,'demo',$2,$3,$4,$5) ON CONFLICT (endpoint) DO UPDATE SET
        user_id=EXCLUDED.user_id,game=EXCLUDED.game,p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth`,
        [endpoint, user.id, game, device.p256dh, device.auth],
      )
    })
    res.sendStatus(204)
  })

  // The same device can turn off its alerts even if its login has expired.
  routes.delete('/demo/alerts', async (req, res) => {
    const { endpoint, keys: device } = subscription(req.body?.subscription)
    await db.query('DELETE FROM wicket_alerts WHERE endpoint=$1 AND auth=$2', [
      endpoint,
      device.auth,
    ])
    res.sendStatus(204)
  })

  async function deliver(ball: LiveBall) {
    const game = Math.ceil(ball.innings / 2)
    const { score, matchId } = ball
    const recipients = ball.wicket
      ? await db.query<Recipient>(
          'SELECT endpoint,auth,p256dh FROM wicket_alerts WHERE match_id=$1 AND game=$2',
          [matchId, game],
        )
      : []
    if (score.result)
      await db.query('DELETE FROM wicket_alerts WHERE match_id=$1 AND game<=$2', [matchId, game])
    const payload = JSON.stringify({
      seq: ball.seq,
      title: `Wicket! ${score.team} ${score.runs}/${score.wickets}`,
      body: `${ball.bowler} bowls ${ball.batter} · ${score.overs} overs`,
    })
    const options: webpush.RequestOptions = {
      vapidDetails: {
        ...keys!,
        subject: process.env.VAPID_SUBJECT || 'https://github.com/phanee27/Krikbuzz',
      },
      TTL: 45,
      timeout: 5000,
      urgency: 'high',
    }
    for (let i = 0; i < recipients.length; i += 16) {
      await Promise.all(
        recipients.slice(i, i + 16).map(async ({ endpoint, auth, p256dh }) => {
          try {
            await send({ endpoint, keys: { auth, p256dh } }, payload, options)
          } catch (error) {
            const status = (error as { statusCode?: number }).statusCode
            if (status === 404 || status === 410)
              await db.query(
                'DELETE FROM wicket_alerts WHERE endpoint=$1 AND auth=$2 AND game=$3',
                [endpoint, auth, game],
              )
            else console.warn('Wicket push failed', status ?? 'network error')
          }
        }),
      )
    }
  }

  const active = new Set<Promise<void>>()
  const notify: Publish = (event) => {
    if (!keys || event.type !== 'ball' || (!event.wicket && !event.score.result)) return
    const job = deliver(event).catch(() => console.error('Wicket alerts unavailable'))
    active.add(job)
    void job.finally(() => active.delete(job))
  }
  return { routes, notify, drain: () => Promise.allSettled(active) }
}
