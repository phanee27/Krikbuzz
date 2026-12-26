import type { Outcome, Team } from './cricket.ts'

export function describe(outcome: Outcome) {
  if (outcome === 'W') return 'OUT! Bowled.'
  if (outcome === 'Nb') return 'No-ball. One extra.'
  if (outcome === 'Wd') return 'Wide. One extra.'
  if (outcome === '6') return 'SIX! Over the rope.'
  if (outcome === '4') return 'FOUR! A boundary.'
  if (outcome === '0') return 'No run.'
  return outcome === '1' ? 'One run.' : outcome + ' runs.'
}

export type Summary = {
  innings: number
  team: Team
  score: string
  highlights: string[]
  ai: boolean
}

export type Commentary = { seq: number; commentary: string }
export type InsightEvent =
  | ({ type: 'commentary'; matchId: string } & Commentary)
  | { type: 'summary'; matchId: string; summary: Summary }

export type Answer = { answer: string; seq: number; ai: boolean }
