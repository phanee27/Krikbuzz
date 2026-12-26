import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import type { User } from '../shared/auth.ts'
import type { Database } from './db/database.ts'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function emailOf(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  ) {
    throw new HttpError(400, 'Enter a valid email address.')
  }
  return value.trim().toLowerCase()
}

function passwordOf(value: unknown) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128 || !value.trim()) {
    throw new HttpError(400, 'Use a password between 8 and 128 characters.')
  }
  return value
}

function deriveKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex')
  const key = await deriveKey(password, salt)
  return `scrypt-v1:${salt}:${key.toString('hex')}`
}

async function matchesPassword(password: string, hash?: string) {
  const [version, salt, stored] = hash?.split(':') ?? []
  // Perform the same expensive operation even when the email is unknown.
  const key = await deriveKey(password, salt || 'unknown-account')
  return (
    version === 'scrypt-v1' &&
    /^[0-9a-f]{128}$/.test(stored) &&
    timingSafeEqual(key, Buffer.from(stored, 'hex'))
  )
}

// Admin credentials come only from the server environment, never from public signup.
export async function provisionAdmin(db: Database, email?: string, password?: string) {
  if (!email && !password) return
  if (!email || !password) throw Error('Set both ADMIN_EMAIL and ADMIN_PASSWORD.')
  const address = emailOf(email)
  const hash = await hashPassword(passwordOf(password))
  const rows = await db.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES ('Match admin', $1, $2, 'admin')
     ON CONFLICT (lower(email)) DO NOTHING RETURNING id`,
    [address, hash],
  )
  if (rows.length) return
  const [existing] = await db.query(
    'SELECT role, password_hash FROM users WHERE lower(email) = $1',
    [address],
  )
  if (existing?.role !== 'admin' || !(await matchesPassword(password, existing.password_hash))) {
    throw Error('Admin settings conflict with an existing account. No account was modified.')
  }
}

function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

const cookieName = 'krikbuzz_session'
const cookieOptions = { httpOnly: true, sameSite: 'strict', path: '/api' } as const

function tokenHash(req: Request) {
  const authorization = req.get('Authorization')
  const bearer = authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/i)?.[1]
  const cookie = req
    .get('Cookie')
    ?.split(/;\s*/)
    .find((item) => item.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1)
  // Never let a malformed Authorization header fall back to an unrelated browser session.
  const token = authorization === undefined ? cookie : bearer
  if (!token) throw new HttpError(401, 'Log in to continue.')
  if (!authorization && req.method !== 'GET' && req.get('X-Krikbuzz') !== 'web') {
    throw new HttpError(403, 'Missing browser request header.')
  }
  return digest(token)
}

export async function requireUser(db: Database, req: Request): Promise<User> {
  const [user] = await db.query<User>(
    `SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON s.user_id = u.id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash(req)],
  )
  if (!user) throw new HttpError(401, 'Your session expired. Log in again.')
  return user
}

export async function requireAdmin(db: Database, req: Request) {
  const user = await requireUser(db, req)
  if (user.role !== 'admin') throw new HttpError(403, 'Admin access required.')
  return user
}

function sendSession(req: Request, res: Response, user: User, token: string, status: number) {
  // API clients receive a bearer token. The web app also gets an HttpOnly cookie for reloads.
  if (req.get('X-Krikbuzz') === 'web') {
    res.cookie(cookieName, token, {
      ...cookieOptions,
      secure: req.secure || process.env.COOKIE_SECURE === 'true',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    })
  }
  res.status(status).json({ token, user })
}

const insertSession = `INSERT INTO sessions (token_hash, user_id, expires_at)
  VALUES ($1, $2, now() + interval '7 days')`

export function authRoutes(db: Database) {
  const router = Router()
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  router.post('/signup', async (req, res) => {
    const { name, email, password } = req.body ?? {}
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) {
      throw new HttpError(400, 'Enter a name up to 80 characters.')
    }
    const address = emailOf(email)
    const hash = await hashPassword(passwordOf(password))
    const token = randomBytes(32).toString('base64url')
    const user = await db.transaction(async (tx) => {
      const [fan] = await tx.query<User>(
        `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT (lower(email)) DO NOTHING RETURNING id, name, email, role`,
        [name.trim(), address, hash],
      )
      if (!fan) throw new HttpError(409, 'This email is registered. Log in instead.')
      await tx.query(insertSession, [digest(token), fan.id])
      return fan
    })
    sendSession(req, res, user, token, 201)
  })

  router.post('/login', async (req, res) => {
    const email = emailOf(req.body?.email)
    const password = passwordOf(req.body?.password)
    const [row] = await db.query<User & { password_hash: string }>(
      'SELECT id, name, email, role, password_hash FROM users WHERE lower(email) = $1',
      [email],
    )
    if (!(await matchesPassword(password, row?.password_hash))) {
      throw new HttpError(401, 'Incorrect email or password.')
    }
    const { id, name, role } = row
    const token = randomBytes(32).toString('base64url')
    await db.query(insertSession, [digest(token), id])
    sendSession(req, res, { id, name, role, email }, token, 200)
  })

  router.get('/me', async (req, res) => {
    res.json({ user: await requireUser(db, req) })
  })

  router.post('/logout', async (req, res) => {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash(req)])
    if (!req.get('Authorization')) res.clearCookie(cookieName, cookieOptions)
    res.status(204).end()
  })

  return router
}
