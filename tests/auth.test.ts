import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createApp } from '../server/app.ts'
import { provisionAdmin } from '../server/auth.ts'
import { openDatabase } from '../server/db/database.ts'

test('account and role contract', async (t) => {
  const db = await openDatabase(undefined, 'memory://')
  const server = createApp(db).listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await db.close()
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const api = `http://127.0.0.1:${address.port}/api`
  const credentials = { email: 'Fan@Example.com', password: crypto.randomUUID() }
  const signup = { ...credentials, name: '  Test Fan ', role: 'admin' }
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(api + '/auth/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  const bearer = (token: string) => ({ Authorization: 'Bearer ' + token })
  const me = (token: string) => fetch(api + '/auth/me', { headers: bearer(token) })
  const stats = (token: string) => fetch(api + '/admin/stats', { headers: bearer(token) })
  const simulate = (token?: string) =>
    fetch(api + '/matches/demo/simulate', { method: 'POST', headers: token ? bearer(token) : {} })

  await t.test('rejects malformed requests and invalid registration data', async () => {
    for (const values of [
      { email: 'oops' },
      { password: 'short' },
      { name: ' ' },
      { password: 12345678 },
    ]) {
      assert.equal((await post('signup', { ...signup, ...values })).status, 400)
    }
    const bad = await fetch(api + '/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    })
    assert.equal(bad.status, 400)
  })

  const created = await post('signup', signup)
  assert.equal(created.status, 201)
  const { token, user } = await created.json()
  await t.test('signups are fans, return a bearer token and store only hashes', async () => {
    assert.deepEqual(user, { id: user.id, email: 'fan@example.com', name: 'Test Fan', role: 'fan' })
    assert.deepEqual(await (await me(token)).json(), { user })
    const [account] = await db.query(
      'SELECT password_hash, token_hash FROM users JOIN sessions ON sessions.user_id = users.id',
    )
    assert.ok(!account.password_hash.includes(credentials.password))
    assert.notEqual(account.token_hash, token)
    assert.equal((await post('signup', { ...signup, email: 'fan@example.com' })).status, 409)
    assert.equal((await fetch(api + '/admin/stats')).status, 401)
    assert.equal((await stats(token)).status, 403)
    assert.equal((await simulate()).status, 401)
    assert.equal((await simulate(token)).status, 403)
    assert.equal((await me('invalid')).status, 401)
    await assert.rejects(provisionAdmin(db, credentials.email, credentials.password), /conflict/)
    assert.equal((await stats(token)).status, 403)
  })

  await t.test(
    'login failures give the same error for an unknown email and an incorrect password',
    async () => {
      const wrong = await post('login', { ...credentials, password: crypto.randomUUID() })
      const missing = await post('login', { ...credentials, email: 'missing@example.com' })
      assert.equal(wrong.status, 401)
      assert.equal(missing.status, 401)
      assert.deepEqual(await wrong.json(), await missing.json())
    },
  )

  await t.test(
    'web sessions use HttpOnly cookies and logout revokes only the selected token',
    async () => {
      const login = await post('login', credentials, { 'X-Krikbuzz': 'web' })
      const active = await login.json()
      assert.deepEqual(active.user, user)
      assert.notEqual(active.token, token)
      const cookie = login.headers.get('set-cookie')!
      assert.match(cookie, /HttpOnly/)
      assert.match(cookie, /SameSite=Strict/)
      const headers = { Cookie: cookie.split(';')[0] }
      assert.equal((await fetch(api + '/auth/me', { headers })).status, 200)
      assert.equal(
        (await fetch(api + '/auth/me', { headers: { ...headers, Authorization: 'invalid' } }))
          .status,
        401,
      )
      assert.equal((await post('logout', {}, headers)).status, 403)
      assert.equal((await post('logout', {}, { ...headers, 'X-Krikbuzz': 'web' })).status, 204)
      assert.equal((await me(active.token)).status, 401)
      assert.equal((await me(token)).status, 200)
      assert.equal((await post('logout', {}, bearer(token))).status, 204)
      assert.equal((await me(token)).status, 401)
    },
  )

  await t.test(
    'admins are provisioned on the server and authorization follows role changes and expiry',
    async () => {
      const admin = { email: 'admin@example.com', password: crypto.randomUUID() }
      await provisionAdmin(db, admin.email, admin.password)
      await provisionAdmin(db, admin.email, admin.password)
      const response = await post('login', admin)
      const account = await response.json()
      assert.equal(account.user.role, 'admin')
      assert.deepEqual(await (await stats(account.token)).json(), { fans: 1 })
      const delivery = await simulate(account.token)
      assert.equal(delivery.status, 200)
      assert.equal((await delivery.json()).ball.seq, 1)
      await db.query("UPDATE users SET role = 'fan' WHERE id = $1", [account.user.id])
      assert.equal((await stats(account.token)).status, 403)
      assert.equal((await simulate(account.token)).status, 403)
      await db.query("UPDATE sessions SET expires_at = now() - interval '1 second'")
      assert.equal((await me(account.token)).status, 401)
    },
  )
})
