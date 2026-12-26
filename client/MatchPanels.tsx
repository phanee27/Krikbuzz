import { useState } from 'react'
import { ChevronDown, ChevronUp, ListFilter, Zap } from 'lucide-react'
import type { Ball, Score } from '../shared/cricket.ts'
import { BallBadge } from './Scoreboard.tsx'

export function Scorecard({ score }: { score: Score }) {
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState<number>()
  const previous = expanded && score.firstInnings?.innings === selected && score.firstInnings
  const innings = previous || score
  const batting = expanded
    ? innings.batters
    : score.finished
      ? score.batters
          .filter((b) => b.balls > 0)
          .sort((a, b) => b.runs - a.runs)
          .slice(0, 2)
      : [score.batters[score.striker], score.batters[score.nonStriker]]
  const overIndex = Math.floor(score.legalBalls / 6) % score.bowlers.length
  const bowling = expanded
    ? innings.bowlers
    : score.finished
      ? score.bowlers
          .filter((b) => b.balls > 0 || b.runs > 0)
          .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
          .slice(0, 1)
      : [score.bowlers[overIndex]]
  return (
    <section className="panel" aria-label="Player statistics">
      <div className="panel-title">
        <h2>{expanded ? 'Scorecard' : score.finished ? 'Innings leaders' : 'On the field'}</h2>
        <button
          className="expand"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded)
            setSelected(undefined)
          }}
        >
          {expanded ? 'Show less' : 'Full scorecard'}
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
      </div>
      {expanded && score.firstInnings && (
        <div className="innings-switch">
          {[score.firstInnings, score].map((side) => (
            <button
              key={side.innings}
              aria-pressed={side.innings === innings.innings}
              onClick={() => setSelected(side.innings)}
            >
              {side.team} {side.runs}/{side.wickets}
            </button>
          ))}
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th>R</th>
            <th>B</th>
            <th>4s</th>
            <th>6s</th>
            <th>SR</th>
          </tr>
        </thead>
        <tbody>
          {batting.map((b) => {
            const onStrike = !previous && !score.finished && score.batters[score.striker] === b
            const played =
              b.balls > 0 ||
              b.out ||
              (!previous &&
                (score.batters[score.striker] === b || score.batters[score.nonStriker] === b))
            return (
              <tr key={b.name}>
                <th scope="row">
                  {b.name}
                  {onStrike && (
                    <span className="strike">
                      <span aria-hidden="true">&nbsp;*</span>
                      <span className="sr-only"> on strike</span>
                    </span>
                  )}
                  {expanded && (
                    <small>{b.out ? 'Bowled' : played ? 'Not out' : 'Did not bat'}</small>
                  )}
                </th>
                <td>{played ? b.runs : '–'}</td>
                <td>{played ? b.balls : '–'}</td>
                <td>{played ? b.fours : '–'}</td>
                <td>{played ? b.sixes : '–'}</td>
                <td>{played ? b.strikeRate.toFixed(2) : '–'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <table>
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th>O</th>
            <th>R</th>
            <th>W</th>
            <th>Econ</th>
          </tr>
        </thead>
        <tbody>
          {bowling.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td>{b.overs}</td>
              <td>{b.runs}</td>
              <td>{b.wickets}</td>
              <td>{b.economy.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="stats-footer">
        <span>
          Extras <b>{innings.extras}</b>
        </span>
        <span>
          Run rate <b>{innings.runRate.toFixed(2)}</b>
        </span>
        <span>
          Overs <b>{innings.overs}</b>
        </span>
      </div>
    </section>
  )
}

function describe(ball: Ball) {
  if (ball.commentary) return ball.commentary
  if (ball.wicket) return 'OUT! Bowled.'
  if (ball.outcome === 'Nb') return 'No-ball. One extra.'
  if (ball.outcome === 'Wd') return 'Wide. One extra.'
  if (ball.runs === 6) return 'SIX! Over the rope.'
  if (ball.runs === 4) return 'FOUR! A boundary.'
  if (ball.runs === 0) return 'No run.'
  return ball.runs === 1 ? 'One run.' : ball.runs + ' runs.'
}

export function Feed({ balls, innings }: { balls: Ball[]; innings: number }) {
  const [filter, setFilter] = useState('all')
  const [limit, setLimit] = useState(8)
  const feed = balls
    .filter(
      (b) =>
        b.innings === innings &&
        (filter === 'all' || (filter === 'wickets' ? b.wicket : b.runs === 4 || b.runs === 6)),
    )
    .reverse()
  return (
    <section className="panel" aria-label="Ball-by-ball feed">
      <div className="panel-title">
        <h2>
          <Zap size={19} className="text-blue-700" />
          Ball by ball
        </h2>
        <label className="filter">
          <ListFilter size={15} aria-hidden="true" />
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setLimit(8)
            }}
            aria-label="Filter deliveries"
          >
            <option value="all">All balls</option>
            <option value="boundaries">Boundaries</option>
            <option value="wickets">Wickets</option>
          </select>
        </label>
      </div>
      {feed.length === 0 && (
        <p className="p-6 text-sm text-slate-600">
          No {filter === 'all' ? 'deliveries' : filter} yet this innings.
        </p>
      )}
      <ol>
        {feed.slice(0, limit).map((ball) => (
          <li key={ball.seq} className="delivery" data-seq={ball.seq}>
            <span>
              {ball.over - 1}.{ball.ball}
            </span>
            <BallBadge outcome={ball.outcome} />
            <div>
              <b>
                {ball.bowler} to {ball.batter}
              </b>
              <p>{describe(ball)}</p>
            </div>
          </li>
        ))}
      </ol>
      {feed.length > limit && (
        <button className="more" onClick={() => setLimit(limit + 12)}>
          Show earlier balls <ChevronDown size={16} />
        </button>
      )}
    </section>
  )
}
