import { oversPerInnings, type Score } from './cricket.ts'

export const buckets = ['0-5', '6-10', '11+'] as const
export type Bucket = (typeof buckets)[number]
export type Over = { innings: number; over: number }
export type Prediction = Over & {
  bucket: Bucket
  points: number | null
  actualRuns: number | null
  voided: boolean
}

export type Leader = {
  rank: number
  userId: string
  name: string
  points: number
  played: number
  correct: number
}

export type LeaderboardEvent = { type: 'leaderboard'; seq: number; leaderboard: Leader[] }

// The first delivery starts an over even when it's a wide or a no-ball.
export function nextOver(score: Score | null): Over {
  if (!score) return { innings: 1, over: 1 }
  if (score.finished || score.over === oversPerInnings) {
    return { innings: score.innings + 1, over: 1 }
  }
  return { innings: score.innings, over: score.over + 1 }
}

export function pointsFor(bucket: Bucket, runs: number) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2
  const distance = Math.abs(buckets.indexOf(bucket) - actual)
  return distance === 0 ? 10 : distance === 1 ? 3 : 0
}
