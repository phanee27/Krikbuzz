import type { Provider } from './insights.ts'
export const ballsPerOver = 6
export const oversPerInnings = 20
export const ballLimit = oversPerInnings * ballsPerOver

export type Outcome = '0' | '1' | '2' | '3' | '4' | '5' | '6' | 'W' | 'Wd' | 'Nb'
export type Team = 'India' | 'Australia'

export function deliveryFacts(outcome: Outcome) {
  const legal = outcome !== 'Wd' && outcome !== 'Nb'
  const wicket = outcome === 'W'
  const runs = !legal ? 1 : wicket ? 0 : Number(outcome)
  return { legal, wicket, runs }
}

export function overs(legalBalls: number) {
  return Math.floor(legalBalls / ballsPerOver) + '.' + (legalBalls % ballsPerOver)
}

export type Delivery = {
  innings: number
  over: number
  ball: number
  batter: string
  bowler: string
  outcome: Outcome
}

export type Ball = Delivery &
  ReturnType<typeof deliveryFacts> & {
    type: 'ball'
    matchId: string
    seq: number
    time: number
    commentary: string | null
    provider: Provider | null
    aiCommentary: boolean
  }

export type Innings = {
  innings: number
  team: Team
  runs: number
  wickets: number
  extras: number
  legalBalls: number
  overs: string
  runRate: number
  batters: {
    name: string
    balls: number
    runs: number
    fours: number
    sixes: number
    strikeRate: number
    out: boolean
  }[]
  bowlers: {
    name: string
    balls: number
    runs: number
    wickets: number
    economy: number
    overs: string
  }[]
}

export type Score = Innings & {
  striker: number
  nonStriker: number
  over: number
  overRuns: number
  thisOver: Outcome[]
  freeHit: boolean
  target: number | null
  requiredRate: number | null
  finished: boolean
  firstInnings: Innings | null
  result: string | null
  lastResult: string | null
}

export type LiveBall = Ball & { score: Score }
export type Snapshot = { seq: number; score: Score | null; balls: Ball[] }
