import type { Server } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { WebSocket, WebSocketServer } from 'ws'
import type { Publish } from './simulator.ts'
import type { Database } from './db/database.ts'
import { parseSince } from './matches.ts'
import { readBalls } from './simulator.ts'

type Listener = (seq: number, message: string) => void

// Each connection owns its cursor. During a replay, keep the highest announced
// sequence only. PostgreSQL already holds the ordered queue of committed balls.
export function createHub(db: Database) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const listeners = new Map<WebSocket, { matchId: string; receive: Listener }>()
  const alive = new WeakSet<WebSocket>()

  function subscribe(socket: WebSocket, matchId: string, since: number) {
    let cursor = since
    let through = since
    let replaying = false
    alive.add(socket)
    socket.on('pong', () => alive.add(socket))
    socket.on('error', () => socket.terminate())
    socket.once('close', () => listeners.delete(socket))

    function send(seq: number, message: string) {
      if (socket.readyState !== WebSocket.OPEN) return
      if (socket.bufferedAmount > 2_000_000) {
        socket.close(1013, 'Reconnect from the last received sequence')
        return
      }
      socket.send(message)
      cursor = seq
    }

    function receive(seq: number, message: string) {
      if (seq <= cursor) return
      through = Math.max(through, seq)
      if (replaying) return
      if (seq === cursor + 1) send(seq, message)
      else void replay()
    }

    async function replay() {
      replaying = true
      try {
        do {
          const [head] = await db.query('SELECT last_seq, score FROM matches WHERE id = $1', [
            matchId,
          ])
          if (cursor > head.last_seq) {
            socket.close(1008, 'Sequence ahead of match')
            return
          }
          while (cursor < head.last_seq && socket.readyState === WebSocket.OPEN) {
            const page = await readBalls(db, matchId, cursor, head.last_seq)
            if (!page.length) throw Error('Incomplete replay')
            for (const ball of page) {
              if (socket.readyState !== WebSocket.OPEN) return
              if (ball.seq !== cursor + 1) throw Error('Sequence gap')
              // Attach the matching scorecard to the last delivery of this batch.
              const score = ball.seq === head.last_seq ? head.score : undefined
              send(ball.seq, JSON.stringify({ ...ball, score }))
            }
            while (socket.bufferedAmount > 256000 && socket.readyState === WebSocket.OPEN)
              await sleep(25)
          }
        } while (cursor < through && socket.readyState === WebSocket.OPEN)
        replaying = false
      } catch {
        socket.close(1011, 'Replay interrupted')
      }
    }

    // Subscribe first so a commit during the initial query cannot go unnoticed.
    listeners.set(socket, { matchId, receive })
    void replay()
  }

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!alive.has(socket)) socket.terminate()
      else {
        alive.delete(socket)
        socket.ping()
      }
    }
  }, 15000)
  heartbeat.unref()

  return {
    hasViewers(matchId: string) {
      for (const listener of listeners.values()) if (listener.matchId === matchId) return true
      return false
    },
    attach(server: Server) {
      server.on('upgrade', async (request, socket, head) => {
        const url = URL.parse(request.url || '/', 'http://localhost')
        if (!url) return socket.destroy()
        if (url.pathname !== '/ws') return // Vite handles its own hot reload socket.
        const since = url.searchParams.getAll('since')
        const matchId = url.searchParams.get('matchId')
        let cursor: number
        try {
          cursor = parseSince(since.length > 1 ? since : since[0])
          if (!matchId || url.searchParams.getAll('matchId').length !== 1)
            throw Error('Missing match')
          // The demo is seeded at startup. Other rooms must exist before upgrading.
          if (matchId !== 'demo') {
            socket.once('error', () => socket.destroy())
            const [match] = await db.query('SELECT id FROM matches WHERE id = $1', [matchId])
            if (!match) throw Error('Unknown match')
            if (socket.destroyed) return
          }
        } catch {
          socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
          return
        }
        wss.handleUpgrade(request, socket, head, (ws) => subscribe(ws, matchId, cursor))
      })
    },
    publish(event: Parameters<Publish>[0]) {
      const message = JSON.stringify(event)
      const matchId =
        event.type === 'chat'
          ? event.message.matchId
          : event.type === 'leaderboard'
            ? 'demo'
            : event.matchId
      for (const [socket, listener] of listeners) {
        if (listener.matchId !== matchId || socket.readyState !== WebSocket.OPEN) continue
        if (event.type === 'ball') listener.receive(event.seq, message)
        // Chat and rankings never advance the ball replay cursor.
        else if (socket.bufferedAmount > 2_000_000) socket.close(1013, 'Reconnect to catch up')
        else socket.send(message)
      }
    },
    close() {
      clearInterval(heartbeat)
      for (const socket of wss.clients) socket.terminate()
      wss.close()
    },
  }
}
