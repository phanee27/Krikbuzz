import {
  ballLimit,
  ballsPerOver,
  deliveryFacts,
  overs,
  type Delivery,
  type Innings,
  type Outcome,
  type Score,
  type Team,
} from '../shared/cricket.ts'

// Illustrative demo lineups. The last five players rotate as bowlers.
export const squads: Record<Team, string[]> = {
  India: [
    'Rohit Sharma',
    'Shubman Gill',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Rishabh Pant',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Mohammed Siraj',
    'Jasprit Bumrah',
  ],
  Australia: [
    'Travis Head',
    'Mitchell Marsh',
    'Steve Smith',
    'Glenn Maxwell',
    'Josh Inglis',
    'Tim David',
    'Marcus Stoinis',
    'Pat Cummins',
    'Adam Zampa',
    'Josh Hazlewood',
    'Mitchell Starc',
  ],
}

// Cumulative probabilities. Dots and singles are the two most frequent outcomes.
const distribution: [Outcome, number][] = [
  ['0', 0.3],
  ['1', 0.62],
  ['2', 0.72],
  ['3', 0.73],
  ['4', 0.85],
  ['6', 0.905],
  ['Wd', 0.935],
  ['Nb', 0.95],
  ['W', 1],
]

export function drawOutcome() {
  const roll = Math.random()
  return distribution.find(([, threshold]) => roll < threshold)![0]
}

function rate(runs: number, balls: number, unit = ballsPerOver) {
  return balls ? Number(((runs * unit) / balls).toFixed(2)) : 0
}

function completedInnings(score: Score): Innings {
  const { innings, team, runs, wickets, extras, legalBalls, overs, runRate, batters, bowlers } =
    score
  return { innings, team, runs, wickets, extras, legalBalls, overs, runRate, batters, bowlers }
}

function startInnings(previous: Score | null): Score {
  const firstInnings = previous?.team === 'India' ? completedInnings(previous) : null
  const team = firstInnings ? 'Australia' : 'India'
  const fielding = firstInnings ? 'India' : 'Australia'
  return {
    innings: (previous?.innings ?? 0) + 1,
    team,
    firstInnings,
    target: firstInnings ? firstInnings.runs + 1 : null,
    runs: 0,
    wickets: 0,
    extras: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    requiredRate: null,
    striker: 0,
    nonStriker: 1,
    freeHit: false,
    over: 1,
    overRuns: 0,
    thisOver: [],
    batters: squads[team].map((name) => ({
      name,
      balls: 0,
      runs: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      out: false,
    })),
    bowlers: squads[fielding]
      .slice(-5)
      .reverse()
      .map((name) => ({
        name,
        balls: 0,
        runs: 0,
        wickets: 0,
        economy: 0,
        overs: '0.0',
      })),
    finished: false,
    result: null,
    lastResult: previous?.lastResult ?? null,
  }
}

function swapEnds(score: Score) {
  ;[score.striker, score.nonStriker] = [score.nonStriker, score.striker]
}

function resultFor(score: Score, target: number) {
  if (score.runs >= target) {
    const margin = 10 - score.wickets
    return `Australia won by ${margin} wicket${margin === 1 ? '' : 's'}`
  }
  const margin = target - 1 - score.runs
  if (margin === 0) return 'Match tied'
  return `India won by ${margin} run${margin === 1 ? '' : 's'}`
}

// One deterministic transition. Only the simulator chooses random outcomes.
export function playBall(
  previous: Score | null,
  drawn: Outcome,
): { delivery: Delivery; score: Score } {
  const score = !previous || previous.finished ? startInnings(previous) : structuredClone(previous)
  const over = Math.floor(score.legalBalls / ballsPerOver) + 1
  const ball = (score.legalBalls % ballsPerOver) + 1
  if (score.over !== over) {
    score.over = over
    score.overRuns = 0
    score.thisOver = []
  }

  // This simulator models bowled dismissals only. A free hit survives another extra.
  const outcome = score.freeHit && drawn === 'W' ? '0' : drawn
  const { legal, wicket, runs } = deliveryFacts(outcome)
  const batter = score.batters[score.striker]
  const bowler = score.bowlers[(over - 1) % score.bowlers.length]
  const delivery = {
    innings: score.innings,
    over,
    ball,
    batter: batter.name,
    bowler: bowler.name,
    outcome,
  }

  score.runs += runs
  score.overRuns += runs
  score.thisOver.push(outcome)
  bowler.runs += runs

  if (!legal) {
    score.extras += runs
    if (outcome === 'Nb') score.freeHit = true
  } else {
    score.freeHit = false
    score.legalBalls++
    bowler.balls++
    batter.balls++
    batter.runs += runs
    if (runs === 4) batter.fours++
    if (runs === 6) batter.sixes++
    batter.strikeRate = rate(batter.runs, batter.balls, 100)
    if (wicket) {
      batter.out = true
      bowler.wickets++
      score.wickets++
      if (score.wickets < 10) score.striker = score.wickets + 1
    }
    if (runs % 2 === 1) swapEnds(score)
    if (ball === ballsPerOver) swapEnds(score)
  }

  bowler.overs = overs(bowler.balls)
  bowler.economy = rate(bowler.runs, bowler.balls)
  score.overs = overs(score.legalBalls)
  score.runRate = rate(score.runs, score.legalBalls)
  const remaining = ballLimit - score.legalBalls
  score.finished = remaining === 0 || score.wickets === 10
  if (score.target !== null) {
    score.finished ||= score.runs >= score.target
    score.requiredRate = score.finished ? null : rate(score.target - score.runs, remaining)
    if (score.finished) {
      score.result = resultFor(score, score.target)
      score.lastResult = score.result
    }
  }
  return { delivery, score }
}
