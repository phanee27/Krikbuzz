import { maxOvers, overs, type Score, type Ball, type Outcome } from '../shared/cricket.ts'

const india = [
  'Rohit Sharma',
  'Shubman Gill',
  'Virat Kohli',
  'Suryakumar Yadav',
  'Rishabh Pant',
  'Hardik Pandya',
  'Ravindra Jadeja',
  'Axar Patel',
  'Kuldeep Yadav',
  'Jasprit Bumrah',
  'Arshdeep Singh',
]
const australia = [
  'Travis Head',
  'Mitchell Marsh',
  'Steve Smith',
  'Glenn Maxwell',
  'Josh Inglis',
  'Tim David',
  'Marcus Stoinis',
  'Pat Cummins',
  'Mitchell Starc',
  'Adam Zampa',
  'Josh Hazlewood',
]

function start(previous?: Score): Score {
  const innings = (previous?.innings ?? 0) + 1
  const first = innings % 2 === 1
  const [batting, fielding] = first ? [india, australia] : [australia, india]
  return {
    innings,
    team: first ? 'India' : 'Australia',
    target: first ? null : previous!.runs + 1,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    extras: 0,
    overRuns: 0,
    batters: batting.map((name) => ({ name, balls: 0, runs: 0, fours: 0, sixes: 0, out: false })),
    bowlers: fielding
      .slice(-5)
      .reverse()
      .map((name) => ({ name, balls: 0, runs: 0, wickets: 0 })),
    strike: 0,
    partner: 1,
    finished: false,
  }
}

function draw(): Outcome {
  const r = Math.random()
  return r < 0.03
    ? 'Wd'
    : r < 0.045
      ? 'Nb'
      : r < 0.098
        ? 'W'
        : r < 0.4
          ? '0'
          : r < 0.72
            ? '1'
            : r < 0.82
              ? '2'
              : r < 0.83
                ? '3'
                : r < 0.945
                  ? '4'
                  : '6'
}

export function deliver(previous?: Ball, outcome = draw(), time = Date.now()): Ball {
  const s =
    !previous || previous.score.finished ? start(previous?.score) : structuredClone(previous.score)
  const over = Math.floor(s.legalBalls / 6) + 1
  const ball = (s.legalBalls % 6) + 1
  if (previous?.over !== over || previous.innings !== s.innings) s.overRuns = 0
  const legal = outcome !== 'Nb' && outcome !== 'Wd'
  const wicket = outcome === 'W'
  const runs = wicket ? 0 : legal ? Number(outcome) : 1
  const batter = s.batters[s.strike],
    bowler = s.bowlers[(over - 1) % s.bowlers.length]
  s.runs += runs
  s.overRuns += runs
  bowler.runs += runs
  if (legal) {
    s.legalBalls++
    bowler.balls++
    batter.balls++
    batter.runs += runs
    if (runs === 4) batter.fours++
    if (runs === 6) batter.sixes++
    if (wicket) {
      batter.out = true
      bowler.wickets++
      s.wickets++
      if (s.wickets < 10) s.strike = s.wickets + 1
    }
    if ((runs % 2 === 1) !== (ball === 6)) [s.strike, s.partner] = [s.partner, s.strike]
  } else s.extras++
  s.overs = overs(s.legalBalls)
  s.runRate = s.legalBalls ? Number(((6 * s.runs) / s.legalBalls).toFixed(2)) : 0
  s.finished =
    s.legalBalls === maxOvers * 6 || s.wickets === 10 || (s.target !== null && s.runs >= s.target)
  const phrase = {
    W: 'OUT! ' + batter.name + ' has to go.',
    Wd: 'Wide, one extra.',
    Nb: 'No-ball, one extra.',
    0: 'No run.',
    1: 'A single.',
    2: 'Two runs.',
    3: 'Three runs.',
    4: 'FOUR! A boundary.',
    6: 'SIX! Over the rope.',
  }[outcome]
  return {
    type: 'ball',
    seq: (previous?.seq ?? 0) + 1,
    innings: s.innings,
    over,
    ball,
    legal,
    outcome,
    runs,
    wicket,
    batter: batter.name,
    bowler: bowler.name,
    score: s,
    time,
    commentary: bowler.name + ' to ' + batter.name + ' — ' + phrase,
  }
}
export function opening() {
  let last: Ball | undefined
  const rows: Ball[] = []
  const outcomes: Outcome[] = [
    '1',
    '4',
    '0',
    '0',
    '2',
    '1',
    '0',
    '6',
    'Wd',
    '1',
    '4',
    '0',
    '1',
    'W',
    '0',
    '1',
    '1',
    '4',
    '2',
    '4',
    '0',
    '6',
    '0',
    '0',
    '1',
    '1',
    '2',
    '0',
    '1',
    '0',
    '4',
    '0',
    '4',
    '1',
    '1',
    '6',
    '0',
    '1',
    '0',
    '4',
  ]
  outcomes.forEach((event, i) => {
    last = deliver(last, event, Date.now() - (outcomes.length - i) * 2500)
    rows.push(last)
  })
  return rows
}
