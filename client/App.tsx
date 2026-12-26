import { useEffect, useState } from 'react'
import { Account } from './Account.tsx'

const messages = {
  checking: 'Checking server…',
  online: 'Server online',
  offline: 'Server unreachable',
}

export function App() {
  const [status, setStatus] = useState<keyof typeof messages>('checking')

  async function checkHealth() {
    setStatus('checking')
    try {
      const response = await fetch('/api/health', { signal: AbortSignal.timeout(5000) })
      const healthy = response.ok && (await response.json()).status === 'ok'
      setStatus(healthy ? 'online' : 'offline')
    } catch {
      setStatus('offline')
    }
  }

  useEffect(() => {
    void checkHealth()
  }, [])

  return (
    <>
      <header className="bg-navy text-white">
        <div className="container-width flex h-17 items-center justify-between sm:h-20">
          <div className="flex items-center gap-1 text-base font-black italic tracking-tight min-[370px]:text-xl sm:gap-2 sm:text-2xl">
            <img src="/ball.svg" alt="" width="30" height="30" className="max-[370px]:size-6" />
            <span>
              Krikbuzz <span className="text-lime">Live</span>
            </span>
          </div>
          <Account />
        </div>
      </header>
      <main className="container-width py-8 sm:py-14">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Match centre</h1>
          <div
            className="flex items-center gap-2 text-xs font-medium text-slate-600 sm:text-sm"
            role="status"
          >
            <span className="status-dot" data-status={status} />
            {messages[status]}
          </div>
        </div>
        <section className="stadium rounded-3xl text-white" aria-labelledby="match-status">
          <div className="px-7 pt-10 sm:px-12 sm:py-24 lg:px-16">
            <h2
              id="match-status"
              className="font-display text-5xl font-bold uppercase sm:text-6xl lg:text-7xl"
            >
              {status === 'offline' ? 'Connection lost' : 'Before the toss'}
            </h2>
            <p className="mt-4 max-w-80 text-[15px] leading-relaxed text-blue-100 sm:text-base">
              {status === 'offline'
                ? 'We couldn’t reach the match server. Check your connection and try again.'
                : 'The score and ball-by-ball commentary will appear here when play begins.'}
            </p>
            <button
              className="mt-7 flex min-h-12 items-center gap-2 rounded-full bg-lime px-6 text-sm font-bold text-navy hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-4 focus-visible:outline-white disabled:opacity-70"
              disabled={status === 'checking'}
              onClick={checkHealth}
            >
              <svg
                aria-hidden="true"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 10A9 9 0 1 0 19 18M21 4v6h-6" />
              </svg>
              {status === 'offline' ? 'Try again' : 'Check connection'}
            </button>
          </div>
        </section>
      </main>
    </>
  )
}
