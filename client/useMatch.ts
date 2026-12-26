import { remember, restore } from './offline.ts'
import type { Summary, Commentary, InsightEvent } from '../shared/insights.ts'
import { useEffect, useRef, useState } from 'react'
import type { Ball, Score, Snapshot } from '../shared/cricket.ts'
import type { Leader, LeaderboardEvent } from '../shared/predictions.ts'

import { useChat } from './FanChat.tsx'
import type { ChatEvent } from '../shared/chat.ts'

export function useMatch() {
  const chat = useChat()
  const [summary, setSummary] = useState<Summary | null>(null)
  const [match, setMatch] = useState<Snapshot | null>(null)
  const [status, setStatus] = useState<'loading' | 'live' | 'offline'>('loading')
  useEffect(() => {
    if (match && status === 'live') remember(match)
  }, [match, status])
  const retry = useRef(() => {})
  const [leaders, setLeaders] = useState<Leader[] | null>(null)
  const [boardError, setBoardError] = useState(false)
  const boardVersion = useRef(0)
  async function refreshBoard() {
    const request = ++boardVersion.current
    try {
      const res = await fetch('/api/matches/demo/leaderboard', {
        signal: AbortSignal.timeout(6000),
      })
      if (!res.ok) throw Error()
      const data = await res.json()
      if (request === boardVersion.current) {
        setLeaders(data.leaderboard)
        setBoardError(false)
      }
    } catch {
      if (request === boardVersion.current) setBoardError(true)
    }
  }

  useEffect(() => {
    let stopped = false
    let socket: WebSocket | undefined
    let timer: number | undefined
    let delay = 500
    let cursor: number | undefined
    let connecting = false
    let pending: Ball[] = []
    let lastRanking = 0
    // Commentary can arrive while the corresponding ball is still in replay.
    const lines = new Map<number, Commentary>()
    function annotated(ball: Ball) {
      const line = lines.get(ball.seq)
      return line
        ? { ...ball, commentary: line.commentary, provider: line.provider, aiCommentary: true }
        : ball
    }
    function mergeInsights(updates: Commentary[], recap?: Summary | null) {
      if (recap) setSummary((old) => (!old || old.innings < recap.innings ? recap : old))
      if (!updates.length) return
      for (const item of updates) lines.set(item.seq, item)
      setMatch((current) => (current ? { ...current, balls: current.balls.map(annotated) } : null))
    }
    async function syncInsights(ws: WebSocket) {
      try {
        const response = await fetch('/api/matches/demo/insights', {
          signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) return
        const data = await response.json()
        if (!stopped && ws === socket) mergeInsights(data.lines, data.summary)
      } catch {
        // Keep the delivery descriptions from the replay until the next reconnect.
      }
    }

    function reconnect() {
      if (stopped) return
      if (cursor === undefined) setMatch((current) => current ?? restore())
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
          void refreshBoard()
          void chat.refresh()
          void syncInsights(ws)
          watchdog()
        }
        ws.onmessage = ({ data }) => {
          if (stopped || cursor === undefined) return
          const event: (Ball & { score?: Score }) | LeaderboardEvent | ChatEvent | InsightEvent =
            JSON.parse(data)
          if (event.type === 'summary') return mergeInsights([], event.summary)
          if (event.type === 'commentary') return mergeInsights([event])
          if (event.type === 'chat') {
            chat.merge([event.message])
            return
          }
          if (event.type === 'leaderboard') {
            if (event.seq > lastRanking) {
              lastRanking = event.seq
              boardVersion.current++
              setLeaders(event.leaderboard)
              setBoardError(false)
            }
            return
          }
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
            for (const seq of lines.keys()) if (seq <= ball.seq - 256) lines.delete(seq)
            const batch = pending.map(annotated)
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
            lastRanking = 0
            lines.clear()
            setSummary(null)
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

  return {
    chat,
    summary,
    match,
    status,
    retry: () => retry.current(),
    leaders,
    boardError,
    refreshBoard,
  }
}
