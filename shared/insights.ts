import type { Team } from './cricket.ts'

export type Provider = 'Gemini' | 'Groq' | 'Ollama'
export type Summary = {
  innings: number
  team: Team
  score: string
  highlights: string[]
  ai: true
  provider: Provider
}

export type Commentary = { seq: number; commentary: string; provider: Provider }
export type InsightEvent =
  | ({ type: 'commentary'; matchId: string } & Commentary)
  | { type: 'summary'; matchId: string; summary: Summary }

export type Answer = { answer: string; seq: number; ai: true; provider: Provider; refused: boolean }
