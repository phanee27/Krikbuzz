import { useLayoutEffect, useRef, useState, type SubmitEvent } from 'react'
import { ArrowDown, MessagesSquare, Send, ShieldCheck } from 'lucide-react'
import type { User } from '../shared/auth.ts'
import { chatLimit, historyLimit, type ChatMessage } from '../shared/chat.ts'

const endpoint = '/api/matches/demo/chat'
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

export function useChat() {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const version = useRef(0)

  // History, a POST response and the socket can arrive in any order.
  function merge(batch: ChatMessage[]) {
    setMessages((current) => {
      const byId = new Map((current ?? []).map((item) => [item.id, item]))
      for (const item of batch) byId.set(item.id, item)
      return [...byId.values()].sort((a, b) => a.id - b.id).slice(-historyLimit)
    })
  }

  async function refresh() {
    const request = ++version.current
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(6000) })
      if (!response.ok) throw Error()
      const data = await response.json()
      if (request === version.current) {
        merge(data.messages)
        setFailed(false)
      }
    } catch {
      if (request === version.current) setFailed(true)
    }
  }
  return { messages, failed, merge, refresh }
}

type Props = {
  chat: ReturnType<typeof useChat>
  user: User | null
  connected: boolean
  onLogin: () => void
}

export function FanChat({ chat, user, connected, onLogin }: Props) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unread, setUnread] = useState(false)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const latest = chat.messages?.at(-1)?.id

  function jump() {
    follow.current = true
    if (log.current) log.current.scrollTop = log.current.scrollHeight
    setUnread(false)
  }
  useLayoutEffect(() => {
    if (follow.current) jump()
    else setUnread(true)
  }, [latest])

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!user || !connected || !draft.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Krikbuzz': 'web' },
        body: JSON.stringify({ text: draft.trim() }),
        signal: AbortSignal.timeout(16000),
      })
      const result = await response.json()
      if (!response.ok) {
        setError(result.error || 'Could not send. Try again.')
        return
      }
      chat.merge([result.message])
      setDraft('')
      jump()
    } catch {
      setError('Could not confirm delivery. Check the chat before sending again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-label="Fan chat">
      <div className="panel-title">
        <h2>
          <MessagesSquare size={19} className="text-blue-700" />
          Fan chat
        </h2>
        <span className="flex items-center gap-1 text-xs font-semibold text-slate-600">
          <ShieldCheck size={15} /> Moderated
        </span>
      </div>
      {chat.failed && (
        <p className="rank-note" role="status">
          Chat history unavailable. <button onClick={chat.refresh}>Retry chat</button>
        </p>
      )}
      <div className="relative border-y border-slate-100">
        <div
          role="log"
          aria-label="Match messages"
          tabIndex={0}
          ref={log}
          onScroll={({ currentTarget: el }) => {
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36
            if (follow.current) setUnread(false)
          }}
          className="max-h-72 space-y-4 overflow-y-auto bg-slate-50 px-4 py-4 text-sm sm:px-[22px] focus-visible:-outline-offset-3"
        >
          {!chat.failed && !chat.messages && <p>Loading chat…</p>}
          {chat.messages?.length === 0 && (
            <p className="py-3 text-center text-slate-600">
              No messages yet. Be the first to cheer!
            </p>
          )}
          {chat.messages?.map((message) => {
            const mine = user?.id === message.userId
            return (
              <div key={message.id} className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold uppercase ${mine ? 'bg-lime' : 'bg-blue-100 text-blue-900'}`}
                >
                  {Array.from(message.name)[0]}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <b className="truncate" dir="auto">
                      {message.name}
                    </b>
                    {mine && <span className="font-semibold text-blue-700">You</span>}
                    <time
                      dateTime={new Date(message.time).toISOString()}
                      className="shrink-0 text-slate-600"
                    >
                      {clock.format(message.time)}
                    </time>
                  </div>
                  <p dir="auto" className="mt-0.5 wrap-anywhere">
                    {message.text}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
        {unread && (
          <button
            className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full bg-navy px-3 py-2 text-xs text-white"
            onClick={jump}
          >
            <ArrowDown size={14} />
            New messages
          </button>
        )}
      </div>
      {user ? (
        <form className="p-4 sm:px-[22px]" onSubmit={send}>
          <div className="flex gap-2">
            <input
              className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-base"
              aria-label="Chat message"
              placeholder={connected ? 'Cheer for your team…' : 'Waiting for connection…'}
              readOnly={busy}
              value={draft}
              onChange={(event) => {
                setDraft(Array.from(event.target.value).slice(0, chatLimit).join(''))
                setError('')
              }}
            />
            <button
              aria-label="Send message"
              disabled={busy || !draft.trim() || !connected}
              className="grid size-11 place-items-center rounded-xl bg-navy text-white hover:bg-blue-800 disabled:bg-slate-200 disabled:text-slate-600"
            >
              <Send size={18} />
            </button>
          </div>
          <div className="mt-2 flex justify-between gap-2 text-xs text-slate-600">
            <span role="status">{busy ? 'Checking message…' : '5 messages per 10 seconds'}</span>
            <span>
              {Array.from(draft).length}/{chatLimit}
            </span>
          </div>
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              {error}
            </p>
          )}
        </form>
      ) : (
        <div className="px-4 py-3 sm:px-[22px]">
          <button
            onClick={onLogin}
            className="h-11 w-full rounded-xl bg-navy text-sm font-bold text-white hover:bg-blue-800"
          >
            Log in to chat
          </button>
        </div>
      )}
    </section>
  )
}
