export const buckets = ['0-5', '6-10', '11+'] as const
export type Bucket = (typeof buckets)[number]
export const maxOvers = 20
export type Outcome = '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'Wd' | 'Nb'
export type Batter = {
  name: string
  runs: number
  balls: number
  fours: number
  sixes: number
  out: boolean
}
export type Bowler = { name: string; runs: number; balls: number; wickets: number }
export type Score = {
  innings: number
  team: string
  target: number | null
  runs: number
  wickets: number
  legalBalls: number
  overs: string
  runRate: number
  extras: number
  overRuns: number
  batters: Batter[]
  bowlers: Bowler[]
  strike: number
  partner: number
  finished: boolean
}
export type Ball = {
  type: 'ball'
  seq: number
  innings: number
  over: number
  ball: number
  legal: boolean
  outcome: Outcome
  runs: number
  wicket: boolean
  batter: string
  bowler: string
  score: Score
  commentary: string
  time: number
}
export type Chat = { id: number; name: string; text: string; time: number }
export type Rank = { id: string; name: string; points: number; correct: number; played: number }
export type Summary = { innings: number; highlights: string[] }
export type Fan = { id: string; name: string; email: string; role: 'fan' | 'admin' }
export type Prediction = { innings: number; over: number; bucket: Bucket; points: number | null }
export type Event =
  | Ball
  | { type: 'chat'; message: Chat }
  | { type: 'leaderboard'; leaders: Rank[] }
  | { type: 'commentary'; seq: number; commentary: string }
  | { type: 'summary'; summary: Summary }

export const overs = (balls: number) => Math.floor(balls / 6) + '.' + (balls % 6)
export function nextOver(last: Ball) {
  if (last.score.finished || last.over === maxOvers) return { innings: last.innings + 1, over: 1 }
  return { innings: last.innings, over: last.over + 1 }
}
export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+')
export function pointsFor(guess: Bucket, runs: number) {
  return [10, 3, 0][Math.abs(buckets.indexOf(guess) - buckets.indexOf(bucketFor(runs)))]
}
