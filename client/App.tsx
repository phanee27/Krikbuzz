import { Account } from './Account.tsx'
import { Scoreboard } from './Scoreboard.tsx'
import { Feed, Scorecard } from './MatchPanels.tsx'
import { useMatch } from './useMatch.ts'
import { RefreshCw } from 'lucide-react'

export function App() {
  const { match, status, retry } = useMatch()
  const score = match?.score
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
      <main className="container-width">
        <h1 className="sr-only">India vs Australia · T20 match centre</h1>
        {status === 'offline' && (
          <div className="offline" role="alert">
            <span>Connection lost. Reconnecting…</span>
            <button onClick={retry}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        )}
        {match && score ? (
          <>
            <Scoreboard score={score} last={match.balls.at(-1)} connected={status === 'live'} />
            <div className="panels">
              <Scorecard score={score} />
              <Feed balls={match.balls} innings={score.innings} key={score.innings} />
            </div>
            {score.lastResult && (
              <p className="mt-6 text-sm text-slate-600">Last result · {score.lastResult}</p>
            )}
          </>
        ) : (
          status !== 'offline' && (
            <div role="status" className="stadium loading">
              {match ? 'Waiting for the first ball…' : 'Loading match…'}
            </div>
          )
        )}
      </main>
    </>
  )
}
