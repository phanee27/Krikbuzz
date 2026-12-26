import { useEffect, useRef, useState } from 'react'
import type { Ball, Score, Snapshot } from '../shared/cricket.ts'

export function useMatch() {
  const [match, setMatch] = useState<Snapshot | null>(null)
  const [status, setStatus] = useState<'loading' | 'live' | 'offline'>('loading')
  const retry = useRef(() => {})

  useEffect(() => {
    let stopped = false
    let socket: WebSocket | undefined
    let timer: number | undefined
    let delay = 500
    let cursor: number | undefined
    let connecting = false
    let pending: Ball[] = []

    function reconnect() {
      if (stopped) return
      setStatus('offline')
      window.clearTimeout(timer)
      timer = window.setTimeout(connect, delay)
      delay = Math.min(delay * 2, 8000)
    }

    async function connect() {
      if (stopped || connecting || socket) return
      connecting = true
      window.clearTimeout(timer)
      try {
        // Only fetch a snapshot on first load. Reconnect using the last accepted sequence.
        if (cursor === undefined) {
          const response = await fetch('/api/matches/demo/snapshot', {
            signal: AbortSignal.timeout(5000),
          })
          if (!response.ok) throw Error('Match unavailable')
          const initial: Snapshot = await response.json()
          if (stopped) return
          cursor = initial.seq
          setMatch(initial)
        }
        const url = new URL('/ws', location.href)
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
        url.search = new URLSearchParams({ matchId: 'demo', since: String(cursor) }).toString()
        const ws = new WebSocket(url)
        socket = ws
        function watchdog() {
          window.clearTimeout(timer)
          timer = window.setTimeout(() => ws.close(), 10000)
        }
        watchdog()
        ws.onopen = () => {
          if (stopped) return
          setStatus('live')
          watchdog()
        }
        ws.onmessage = ({ data }) => {
          if (stopped || cursor === undefined) return
          const event: Ball & { score?: Score } = JSON.parse(data)
          if (event.type !== 'ball' || event.seq <= cursor) return
          if (event.seq !== cursor + 1) return ws.close()
          delay = 500
          watchdog()
          const { score, ...ball } = event
          cursor = ball.seq
          pending.push(ball)
          if (pending.length > 256) pending.shift()
          // A replay ends with an authoritative scorecard. Apply the whole batch together.
          if (score) {
            const batch = pending
            pending = []
            setMatch((current) => ({
              seq: ball.seq,
              score,
              balls: [...(current?.balls ?? []), ...batch].slice(-256),
            }))
          }
        }
        ws.onclose = (event) => {
          socket = undefined
          if (event.code === 1008) {
            cursor = undefined
            pending = []
          }
          reconnect()
        }
      } catch {
        reconnect()
      } finally {
        connecting = false
      }
    }

    function offline() {
      setStatus('offline')
      socket?.close()
    }
    retry.current = connect
    window.addEventListener('online', connect)
    window.addEventListener('offline', offline)
    void connect()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', offline)
      socket?.close()
    }
  }, [])

  return { match, status, retry: () => retry.current() }
}
