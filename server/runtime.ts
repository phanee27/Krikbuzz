import type { Database } from './db/database.ts'

export function runtime(env: NodeJS.ProcessEnv, args: string[]) {
  const hosted = args.includes('--hosted')
  const production = hosted || args.includes('--production')
  const host = env.HOST || (hosted ? '0.0.0.0' : '127.0.0.1')
  const port = Number(env.PORT || 3000)
  const proxyHops = Number(env.TRUST_PROXY_HOPS || 0)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid PORT')
  if (!Number.isSafeInteger(proxyHops) || proxyHops < 0) throw Error('Invalid TRUST_PROXY_HOPS')
  if (env.AI_PROVIDER && !['auto', 'ollama'].includes(env.AI_PROVIDER))
    throw Error('Use auto or ollama for AI_PROVIDER.')
  if (hosted) {
    if (!env.DATABASE_URL?.trim()) throw Error('Hosted mode requires DATABASE_URL.')
    if (env.AI_PROVIDER === 'ollama' && !env.OLLAMA_URL?.trim())
      throw Error('Hosted Ollama-only mode requires OLLAMA_URL.')
    if (![env.GEMINI_API_KEY, env.GROQ_API_KEY, env.OLLAMA_URL].some((value) => value?.trim()))
      console.warn(
        'No AI provider configured. Live scoring is available, but AI and chat posting are disabled.',
      )
  }
  return { hosted, production, port, host, proxyHops }
}

// Keep maintenance out of the simulator transaction. Skip overlapping runs and
// wait for work already started before closing the database.
export function maintenance(db: Database, recover: () => Promise<void>) {
  async function run() {
    await recover()
    if (Date.now() >= nextCleanup) {
      await db.query(`DELETE FROM sessions WHERE token_hash IN (
        SELECT token_hash FROM sessions WHERE expires_at <= now()
        ORDER BY expires_at LIMIT 1000
      )`)
      nextCleanup = Date.now() + 3600000
    }
  }
  let nextCleanup = 0
  let task: Promise<void> | undefined
  function tick() {
    if (!task)
      task = run()
        .catch(() => console.error('Scheduled database maintenance failed'))
        .finally(() => {
          task = undefined
        })
  }
  tick()
  const timer = setInterval(tick, 10000).unref()
  return async () => {
    clearInterval(timer)
    await task
  }
}
