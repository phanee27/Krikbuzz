import type { ReactNode } from 'react'
import { Radio, WifiOff } from 'lucide-react'
import { ballLimit, type Ball, type Outcome, type Score, type Team } from '../shared/cricket.ts'

function Flag({ team }: { team: Team }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 36 24" className="flag">
      {team === 'India' ? (
        <>
          <path fill="#ff913e" d="M0 0h36v8H0z" />
          <path fill="#fff" d="M0 8h36v8H0z" />
          <path fill="#19a155" d="M0 16h36v8H0z" />
          <circle cx="18" cy="12" r="3.3" fill="none" stroke="#173297" strokeWidth=".7" />
          {Array.from({ length: 12 }, (_, i) => (
            <path
              key={i}
              stroke="#173297"
              strokeWidth=".25"
              d="M18 8.7v6.6"
              transform={`rotate(${i * 15} 18 12)`}
            />
          ))}
        </>
      ) : (
        <>
          <path fill="#072471" d="M0 0h36v24H0z" />
          <path d="m0 0 18 12M18 0 0 12" stroke="white" strokeWidth="2.5" />
          <path d="m0 0 18 12M18 0 0 12" stroke="#eb2345" strokeWidth=".9" />
          <path d="M9 0v12M0 6h18" stroke="white" strokeWidth="4" />
          <path d="M9 0v12M0 6h18" stroke="#eb2345" strokeWidth="2" />
          {[
            [9, 18, 1.4],
            [27, 4, 0.8],
            [22, 11, 0.8],
            [32, 9, 0.8],
            [29, 13, 0.5],
            [27, 20, 0.8],
          ].map(([x, y, s]) => (
            <path
              key={y}
              fill="white"
              transform={`translate(${x} ${y}) scale(${s})`}
              d="M0-2.6.6-1 2-1.6 1.1 0 2.5.6 1 1 1.1 2.4 0 1.3-1.1 2.4-1 1-2.5.6-1.1 0-2-1.6-.6-1Z"
            />
          ))}
        </>
      )}
    </svg>
  )
}

export function BallBadge({ outcome }: { outcome: Outcome }) {
  return (
    <span className="ball-badge" data-outcome={outcome}>
      {outcome}
    </span>
  )
}

function situation(score: Score) {
  if (score.result) return score.result
  if (score.target !== null) {
    const runs = score.target - score.runs
    const balls = ballLimit - score.legalBalls
    return `Australia need ${runs} run${runs === 1 ? '' : 's'} from ${balls} ball${balls === 1 ? '' : 's'}`
  }
  if (score.finished) return `Innings break · Australia need ${score.runs + 1} to win`
  return score.wickets === 0
    ? 'India batting first'
    : `India batting first · ${10 - score.wickets} wickets left`
}

export function Scoreboard({
  score,
  last,
  connected,
  children,
}: {
  score: Score
  last?: Ball
  connected: boolean
  children?: ReactNode
}) {
  const opponent = score.team === 'India' ? 'Australia' : 'India'
  const highlight = last?.wicket
    ? 'Wicket!'
    : last?.outcome === '6'
      ? 'Six!'
      : last?.outcome === '4'
        ? 'Four!'
        : null
  const remaining = 6 - score.thisOver.filter((o) => o !== 'Wd' && o !== 'Nb').length
  return (
    <section className="scoreboard" aria-label="Live scoreboard">
      <div className="stadium">
        <div className="match-meta">
          <span role="status" className={connected ? 'live' : 'disconnected'}>
            {connected ? <Radio size={15} /> : <WifiOff size={15} />}
            {connected ? 'Live' : 'Offline'}
          </span>
          <span>T20</span>
          <span>{score.target === null ? '1st innings' : '2nd innings'}</span>
          <span className="simulation">Simulation</span>
          {children}
        </div>
        <div className="batting-side">
          <Flag team={score.team} />
          <h2>{score.team}</h2>
          <strong>
            {score.runs}/{score.wickets}
          </strong>
          <span>({score.overs} ov)</span>
        </div>
        <div className="other-side">
          <Flag team={opponent} />
          <b>{opponent}</b>
          {score.firstInnings ? (
            <span>
              {score.firstInnings.runs}/{score.firstInnings.wickets} ({score.firstInnings.overs} ov)
            </span>
          ) : (
            <span>Yet to bat</span>
          )}
        </div>
        <div className="rates">
          <span>
            CRR <b>{score.runRate.toFixed(2)}</b>
          </span>
          {score.requiredRate !== null && (
            <span>
              RRR <b>{score.requiredRate.toFixed(2)}</b>
            </span>
          )}
          {score.target !== null && (
            <span>
              Target <b>{score.target}</b>
            </span>
          )}
          {score.freeHit && !score.finished && <b className="text-lime">Free hit</b>}
        </div>
        <p className="situation">{situation(score)}</p>
        {highlight && connected && (
          <span key={last?.seq} aria-hidden="true" className="celebrate" data-wicket={last?.wicket}>
            {highlight}
          </span>
        )}
      </div>
      <div className="over-strip">
        <span>This over</span>
        <div className="over-balls">
          {score.thisOver.map((outcome, i) => (
            <BallBadge key={i} outcome={outcome} />
          ))}
          {!score.finished &&
            Array.from({ length: remaining }, (_, i) => (
              <span key={'upcoming' + i} className="upcoming" aria-hidden="true" />
            ))}
        </div>
        <b>
          {score.overRuns} {score.overRuns === 1 ? 'run' : 'runs'}
        </b>
      </div>
      <span className="sr-only" role="status">
        {score.team} {score.runs} for {score.wickets} after {score.overs} overs. {situation(score)}
      </span>
    </section>
  )
}
