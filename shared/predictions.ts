import { oversPerInnings, type Score, type Outcome } from './cricket.ts'

export const buckets = ['0-5', '6-10', '11+'] as const
export type Bucket = (typeof buckets)[number]
export const eventLabels = {
  wide: 'Wide',
  'no-ball': 'No-ball',
  'free-hit': 'Free hit',
  wicket: 'Wicket',
  four: 'Four',
  six: 'Six',
} as const
export type EventPick = keyof typeof eventLabels
export const eventOptions = Object.keys(eventLabels) as EventPick[]

const eventByOutcome: Partial<Record<Outcome, EventPick>> = {
  Wd: 'wide',
  Nb: 'no-ball',
  W: 'wicket',
  '4': 'four',
  '6': 'six',
}

export function eventsInOver(outcomes: Outcome[]) {
  const hits = new Set<EventPick>()
  let freeHitDue = false
  for (const outcome of outcomes) {
    const event = eventByOutcome[outcome]
    if (event) hits.add(event)
    // A chase can end on the no-ball itself, with no free hit ever faced.
    if (outcome === 'Nb') freeHitDue = true
    else if (freeHitDue && outcome !== 'Wd') {
      hits.add('free-hit')
      freeHitDue = false
    }
  }
  return [...hits]
}
export type Over = { innings: number; over: number }
export type Prediction = Over & {
  bucket: Bucket
  event: EventPick | null
  eventHit: boolean | null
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
