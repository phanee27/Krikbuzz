import { useEffect, useState } from 'react'
import { Check, ChevronDown, History, LockKeyhole, Target, Trophy, Zap } from 'lucide-react'
import type { User } from '../shared/auth.ts'
import { ballsPerOver, type Score } from '../shared/cricket.ts'
import {
  buckets,
  eventLabels,
  eventOptions,
  type EventPick,
  type Bucket,
  type Leader,
  type Over,
  type Prediction,
} from '../shared/predictions.ts'

const endpoint = '/api/matches/demo/predictions'

function team(innings: number) {
  return innings % 2 === 1 ? 'India' : 'Australia'
}

export function usePicks(user: User | null, score: Score | null, connected: boolean) {
  const [data, setData] = useState<{ owner: string; picks: Prediction[] }>()
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)
  const refresh = () => setVersion((n) => n + 1)
  const innings = score?.innings
  const completed = Math.floor((score?.legalBalls ?? 0) / ballsPerOver)
  const owner = user?.id
  useEffect(() => {
    if (!owner) {
      setData(undefined)
      setFailed(false)
      return
    }
    if (!connected) return
    let active = true
    async function load(id: string) {
      try {
        const response = await fetch(endpoint, { signal: AbortSignal.timeout(6000) })
        if (!response.ok) throw Error()
        const { predictions } = await response.json()
        if (active) {
          setData({ owner: id, picks: predictions })
          setFailed(false)
        }
      } catch {
        if (active) setFailed(true)
      }
    }
    void load(owner)
    return () => {
      active = false
    }
  }, [owner, connected, innings, completed, score?.finished, version])
  return { picks: owner && owner === data?.owner ? data.picks : null, failed, refresh }
}

type Controls = {
  target: Over
  user: User | null
  connected: boolean
  onLogin: () => void
  history: ReturnType<typeof usePicks>
}

export function PredictionCard({ target, user, connected, onLogin, history }: Controls) {
  const [choice, setChoice] = useState<Bucket>()
  const [event, setEvent] = useState<EventPick | null>(null)
  const [saved, setSaved] = useState<{ owner: string; pick: Prediction }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const locked =
    (saved && saved.owner === user?.id ? saved.pick : undefined) ??
    history.picks?.find((p) => p.innings === target.innings && p.over === target.over)
  useEffect(() => {
    if (!user) {
      setChoice(undefined)
      setEvent(null)
      setSaved(undefined)
      setError('')
    }
  }, [user])
  const canPick = connected && !busy && !locked && (!user || (!!history.picks && !history.failed))

  async function submit() {
    if (!user) return onLogin()
    if (!canPick || !choice) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Krikbuzz': 'web' },
        body: JSON.stringify({ ...target, bucket: choice, event }),
        signal: AbortSignal.timeout(6000),
      })
      const result = await response.json()
      if (response.ok) setSaved({ owner: user.id, pick: result })
      else if (response.status === 401) onLogin()
      else setError(result.error || 'Unable to save your pick.')
    } catch {
      setError('Couldn’t confirm this pick. Check your history before retrying.')
    } finally {
      setBusy(false)
      history.refresh()
    }
  }

  return (
    <section className="predict panel" aria-label="Over prediction">
      <div className="pick-prompt">
        <Target size={22} aria-hidden="true" />
        <div>
          <h2>
            Predict runs{' '}
            <span>
              · {team(target.innings)}, over {target.over}
            </span>
          </h2>
          <p>Exact range +10 pts · Adjacent +3 pts</p>
        </div>
      </div>
      <div role="group" aria-label="Select runs for the next over" className="ranges">
        {buckets.map((bucket) => {
          const selected = (locked?.bucket ?? choice) === bucket
          return (
            <button
              key={bucket}
              aria-pressed={selected}
              disabled={!canPick}
              onClick={() => {
                setChoice(bucket)
                setError('')
              }}
            >
              {selected && <Check size={15} />} {bucket.replace('-', '–')}
              <span className="sr-only"> runs</span>
            </button>
          )
        })}
      </div>
      <div className="pick-prompt event-prompt">
        <Zap size={22} aria-hidden="true" />
        <div>
          <h3>
            Predict an event <span>· Optional</span>
          </h3>
          <p>Pick one to happen at least once. No points.</p>
        </div>
      </div>
      <div role="group" aria-label="Optional event in the predicted over" className="event-options">
        {eventOptions.map((option) => {
          const selected = (locked ? locked.event : event) === option
          return (
            <button
              type="button"
              key={option}
              aria-pressed={selected}
              disabled={!canPick}
              onClick={() => setEvent(selected ? null : option)}
            >
              {selected && <Check size={14} aria-hidden="true" />}
              {eventLabels[option]}
            </button>
          )
        })}
      </div>
      {locked ? (
        <div className="locked" role="status">
          <LockKeyhole size={15} /> Pick locked
        </div>
      ) : (
        <button className="lock-pick" onClick={submit} disabled={!canPick || (!!user && !choice)}>
          {!connected ? 'Offline' : busy ? 'Saving…' : user ? 'Lock pick' : 'Log in to play'}
        </button>
      )}
      {error && !locked && (
        <p role="alert" className="pick-error">
          {error}
        </p>
      )}
      {history.failed && user && (
        <p className="pick-error">
          Couldn’t load your picks. <button onClick={history.refresh}>Retry</button> or{' '}
          <button onClick={onLogin}>log in again</button>.
        </p>
      )}
    </section>
  )
}

function EventResult({ pick }: { pick: Prediction }) {
  if (!pick.event) return null
  const result = pick.voided
    ? 'Void'
    : pick.eventHit === null
      ? 'Waiting'
      : pick.eventHit
        ? 'Hit'
        : 'Miss'
  return (
    <span className="event-result" data-result={result}>
      {eventLabels[pick.event]} · {result}
    </span>
  )
}

type RankingProps = {
  user: User | null
  leaders: Leader[] | null
  failed: boolean
  retry: () => void
  history: ReturnType<typeof usePicks>
}

export function Rankings({ user, leaders, failed, retry, history }: RankingProps) {
  const [personal, setPersonal] = useState(false)
  const [limit, setLimit] = useState(5)
  const mine = leaders?.find((row) => row.userId === user?.id)
  const latest = history.picks?.find((p) => p.points !== null || p.voided)
  return (
    <section className="panel rankings" aria-label="Prediction results">
      <div className="panel-title">
        <h2>
          <Trophy size={19} className="text-amber-600" />
          {personal ? 'My picks' : 'Leaderboard'}
        </h2>
        {user && (
          <button className="expand" onClick={() => setPersonal(!personal)}>
            <History size={15} />
            {personal ? 'Leaderboard' : 'My picks'}
          </button>
        )}
      </div>
      {personal ? (
        history.failed ? (
          <p className="rank-note">
            History unavailable. <button onClick={history.refresh}>Retry</button>
          </p>
        ) : !history.picks ? (
          <p className="rank-note">Loading picks…</p>
        ) : !history.picks.length ? (
          <p className="rank-note">Lock a pick before the next over begins.</p>
        ) : (
          <table aria-label="Last 20 picks">
            <thead>
              <tr>
                <th>Team · Over</th>
                <th>Pick</th>
                <th>Runs</th>
                <th>Points</th>
              </tr>
            </thead>
            <tbody>
              {history.picks.map((p) => (
                <tr key={p.innings + '-' + p.over}>
                  <th scope="row">
                    {team(p.innings)} · {p.over}
                    <small>Game {Math.ceil(p.innings / 2)}</small>
                    <EventResult pick={p} />
                  </th>
                  <td>{p.bucket}</td>
                  <td>{p.actualRuns ?? '–'}</td>
                  <td>{p.voided ? 'Void' : p.points === null ? 'Pending' : '+' + p.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : (
        <>
          {latest && (
            <div className="last-pick" role="status">
              <span>
                Last pick · {team(latest.innings)}, over {latest.over}
                <EventResult pick={latest} />
              </span>
              <b>{latest.voided ? 'Over not played' : '+' + latest.points + ' pts'}</b>
            </div>
          )}
          {failed ? (
            <p className="rank-note">
              Rankings unavailable. <button onClick={retry}>Retry</button>
            </p>
          ) : !leaders ? (
            <p className="rank-note">Loading standings…</p>
          ) : !leaders.length ? (
            <p className="rank-note">The first scored prediction will appear here.</p>
          ) : (
            <>
              <ol className="standings">
                {leaders.slice(0, limit).map((row) => (
                  <li key={row.userId} className={row.userId === user?.id ? 'mine' : ''}>
                    <span className="place">{row.rank}</span>
                    <b className="truncate">
                      {row.name}
                      {row.userId === user?.id && ' (you)'}
                    </b>
                    <span>
                      {row.correct}/{row.played} exact
                    </span>
                    <strong>{row.points} pts</strong>
                  </li>
                ))}
              </ol>
              {mine && leaders.indexOf(mine) >= limit && (
                <p className="rank-note">
                  Your rank · #{mine.rank} · {mine.points} pts
                </p>
              )}
              {leaders.length > limit && (
                <button className="more" onClick={() => setLimit((n) => n + 10)}>
                  Show more <ChevronDown size={15} />
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
