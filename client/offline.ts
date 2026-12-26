import type { Snapshot } from '../shared/cricket.ts'

const key = 'krikbuzz.demo.v2'

export function remember(match: Snapshot) {
  if (!match.score) return
  try {
    // Keep a small public snapshot, including both scorecards during a chase.
    localStorage.setItem(key, JSON.stringify({ ...match, balls: match.balls.slice(-24) }))
  } catch {
    // Storage can be disabled or full. Live play still works.
  }
}

export function restore(): Snapshot | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null') as Snapshot | null
    const score = saved?.score
    if (
      !saved ||
      !score ||
      !Array.isArray(saved.balls) ||
      saved.balls.at(-1)?.seq !== saved.seq ||
      !Array.isArray(score.thisOver) ||
      !score.batters?.[score.striker] ||
      !score.batters?.[score.nonStriker] ||
      !score.bowlers?.length
    )
      return null
    return saved
  } catch {
    return null
  }
}
