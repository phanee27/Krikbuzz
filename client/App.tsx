import { InstallApp, WicketAlerts } from './DeviceTools.tsx'
import { AskMatch, Recap } from './MatchInsights.tsx'
import { FanChat } from './FanChat.tsx'
import { Account } from './Account.tsx'
import { Scoreboard } from './Scoreboard.tsx'
import { Feed, Scorecard } from './MatchPanels.tsx'
import { useMatch } from './useMatch.ts'
import { RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
import type { User } from '../shared/auth.ts'
import { nextOver } from '../shared/predictions.ts'
import { PredictionCard, Rankings, usePicks } from './Predictions.tsx'
import './predictions.css'

export function App() {
  const { chat, summary, match, status, retry, leaders, boardError, refreshBoard } = useMatch()
  const [user, setUser] = useState<User | null>(null)
  const loginRef = useRef<() => void>(null)
  const score = match?.score
  const offline = status === 'offline'
  const lastTime = match?.balls.at(-1)?.time
  const game = Math.ceil((score?.innings ?? 1) / 2)
  const target = nextOver(score ?? null)
  const history = usePicks(user, score ?? null, status === 'live')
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
          {!offline && <Account user={user} setUser={setUser} loginRef={loginRef} />}
        </div>
      </header>
      <main className="container-width">
        <h1 className="sr-only">India vs Australia · T20 match centre</h1>
        {status === 'offline' && (
          <div className="offline" role="alert">
            <span>
              Connection lost. Reconnecting…
              {lastTime && (
                <small className="block">
                  Last delivery · {new Date(lastTime).toLocaleString()}
                </small>
              )}
            </span>
            <button onClick={retry}>
              <RefreshCw size={14} /> Retry
            </button>
          </div>
        )}
        {match && score ? (
          <>
            <Scoreboard score={score} last={match.balls.at(-1)} connected={status === 'live'}>
              {status === 'live' && !score.result && (
                <WicketAlerts
                  key={game}
                  game={game}
                  loggedIn={!!user}
                  onLogin={() => loginRef.current?.()}
                />
              )}
            </Scoreboard>
            {!offline && (
              <PredictionCard
                key={target.innings + '-' + target.over}
                target={target}
                user={user}
                history={history}
                connected={status === 'live'}
                onLogin={() => loginRef.current?.()}
              />
            )}
            <div className="panels">
              <div className="score-column">
                <Scorecard score={score} />
                {!offline && (
                  <>
                    <FanChat
                      key={'chat-' + user?.id}
                      chat={chat}
                      user={user}
                      connected={status === 'live'}
                      onLogin={() => loginRef.current?.()}
                    />
                    <Rankings
                      key={user?.id}
                      user={user}
                      history={history}
                      leaders={leaders}
                      failed={boardError}
                      retry={refreshBoard}
                    />
                  </>
                )}
              </div>
              <div className="score-column">
                {!offline && (
                  <AskMatch connected={status === 'live'} chasing={score.target !== null} />
                )}
                {summary && <Recap summary={summary} />}
                <Feed balls={match.balls} innings={score.innings} key={score.innings} />
              </div>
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
        <InstallApp />
      </main>
    </>
  )
}
