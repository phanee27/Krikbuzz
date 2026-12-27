import { squads } from './cricket.ts'

export type Facts = Record<string, string | number | boolean>
const players = Object.values(squads).flat()
const numberWords =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen|century|centuries|half-century|double|triple|hat.trick)\b/i

export function clean(text: string, source: string, limit: number) {
  const line = text.replace(/\s+/g, ' ').trim()
  if (!line || line.length > limit || /[<>{}`]|https?:|\*\*/i.test(line))
    throw Error('Invalid prose')
  for (const fullName of players) {
    const surname = fullName.split(' ').at(-1)!
    const mentioned = new RegExp('\\b' + surname + '\\b', 'i').test(line)
    if (
      mentioned &&
      (!source.includes(surname) ||
        (line.toLowerCase().includes(fullName.toLowerCase()) && !source.includes(fullName)))
    )
      throw Error('Unrelated player')
  }
  return line
}

export const writingRules =
  'Write original concise English prose. No markdown or preamble. Use only supplied cricket data. Copy every numeric fact as its bracketed key, e.g. [runs], never type numbers or number words. Keep each fact attached to the right player. Include units like runs, wickets or overs after their references.'

// The model chooses its wording and the location of each reference. Only the
// server can insert a number. Unknown or missing required references fail closed.
export function grounded(text: string, facts: Facts, required: string[] = []) {
  const draft = clean(text, JSON.stringify(facts), 360)
    .replace(/\[(\d+(?:[./]\d+)*)\]/g, '$1')
    // Groq can echo both a reference and its value, e.g. "[runs]37".
    // Drop the echo only on a complete, exact match to the referenced field.
    .replace(/\[([a-zA-Z]+)\]\s*(\d+(?:[./]\d+)*)(?![\w/])/g, (_, key, value) => {
      if (!Object.hasOwn(facts, key) || String(facts[key]) !== value)
        throw Error('Mismatched reference value')
      return '[' + key + ']'
    })
  // Some smaller models copy a literal figure. Normalize it only when it
  // identifies exactly one field. Never match part of a score or decimal.
  const line = draft.replace(/(?<![\w.+-])\d+(?:[./]\d+)*(?![\w/])/g, (token) => {
    const keys = Object.keys(facts).filter((k) => String(facts[k]) === token)
    return keys.length === 1 ? '[' + keys[0] + ']' : token
  })
  const used = new Set<string>()
  // In "1 six" and "1 four" the second word is a unit, not another number.
  const checkable = line.replace(/\[([a-zA-Z]+)\]\s+(six|four)\b/gi, (match, key, unit) => {
    const metric = unit.toLowerCase() === 'six' ? 'sixes' : 'fours'
    return facts[key] === 1 && key === metric ? '[' + key + ']' : match
  })
  const rest = checkable.replace(/\[([a-zA-Z]+)\]/g, (_, key) => {
    if (!Object.hasOwn(facts, key)) throw Error('Unknown reference')
    if (used.has(key) && /\d/.test(String(facts[key]))) throw Error('Duplicate reference')
    used.add(key)
    return ' '
  })
  if (
    /[\p{N}\[\]]/u.test(rest) ||
    numberWords.test(rest.replace(/\bno one\b/gi, '')) ||
    required.some((key) => !used.has(key))
  )
    throw Error('Unverified figure')
  const units: Record<string, RegExp> = {
    runs: /^(?:wickets?|overs?|balls?|sixes|fours)\b/i,
    balls: /^(?:runs?|wickets?|overs?|sixes|fours)\b/i,
    wickets: /^(?:runs?|overs?|balls?)\b/i,
    overs: /^(?:runs?|wickets?|balls?)\b/i,
    fours: /^(?:runs?|sixes|wickets?|overs?|balls?)\b/i,
    sixes: /^(?:runs?|fours|wickets?|overs?|balls?)\b/i,
    ballsLeft: /^(?:runs?|wickets?|overs?)\b/i,
    runsNeeded: /^(?:balls?|overs?|wickets?)\b/i,
  }
  for (const [, key, word] of line.matchAll(/\[([a-zA-Z]+)\]\s+(\w+)/g)) {
    const metric = key.replace(/^(?:first|second)([A-Z])/, (_, c) => c.toLowerCase())
    if (units[metric]?.test(word)) throw Error('Mismatched statistical unit')
  }
  if (/\[balls\]\s+(?:off|from|in)\s+\[runs\]/i.test(line)) throw Error('Runs and balls reversed')
  return line.replace(/\[([a-zA-Z]+)\]/g, (_, key) => String(facts[key]))
}

export function referenceData(facts: Facts) {
  return Object.fromEntries(
    Object.entries(facts).map(([key, value]) => [
      /\d/.test(String(value)) ? '[' + key + ']' : key,
      value,
    ]),
  )
}
