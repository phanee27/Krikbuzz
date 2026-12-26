import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket } from 'ws'
import type { Ball, Snapshot } from '../shared/cricket.ts'

const root = process.env.TEST_URL || 'http://127.0.0.1:3000'
const url = new URL('/ws?matchId=demo', root)
url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
const snapshot = async (): Promise<Snapshot> =>
  (await fetch(root + '/api/matches/demo/snapshot')).json()
const sockets: WebSocket[] = []

async function connect(since: number) {
  url.searchParams.set('since', String(since))
  const ws = new WebSocket(url)
  sockets.push(ws)
  const received: { seq: number; latency: number }[] = []
  ws.on('message', (data) => {
    const event: Ball = JSON.parse(data.toString())
    if (event.type === 'ball') received.push({ seq: event.seq, latency: Date.now() - event.time })
  })
  await once(ws, 'open', { signal: AbortSignal.timeout(8000) })
  return { ws, received }
}

async function waitFor(done: () => boolean) {
  const end = Date.now() + 15000
  while (!done()) {
    if (Date.now() > end) throw Error('Timed out waiting for deliveries')
    await sleep(20)
  }
}

try {
  const { seq } = await snapshot()
  const fans = await Promise.all(Array.from({ length: 50 }, () => connect(seq)))
  const start = (await snapshot()).seq
  await waitFor(() => fans.every((f) => (f.received.at(-1)?.seq ?? 0) >= start + 3))
  let worst = 0
  for (const { received } of fans) {
    const live = received.filter((event) => event.seq > start && event.seq <= start + 3)
    assert.deepEqual(
      live.map((event) => event.seq),
      [start + 1, start + 2, start + 3],
    )
    worst = Math.max(worst, ...live.map((event) => event.latency))
  }
  console.log(`50 clients × 3 live deliveries. Slowest timestamp-to-receipt: ${worst} ms.`)
  assert.ok(worst < 1000)
  const fan = fans[0]
  fan.ws.terminate()
  const cursor = fan.received.at(-1)!.seq
  await waitFor(() => fans[1].received.at(-1)!.seq >= cursor + 2)
  const back = await connect(cursor)
  await waitFor(() => back.received.length >= 3)
  assert.deepEqual(
    back.received.slice(0, 3).map((b) => b.seq),
    [cursor + 1, cursor + 2, cursor + 3],
  )
  console.log(
    'Reconnected after',
    cursor,
    'and received two missed balls followed by a live delivery.',
  )
} finally {
  for (const socket of sockets) socket.terminate()
}
