import type { Provider } from '../shared/insights.ts'

// A null field is unrestricted prose. Only moderation uses an enum.
type Fields = Record<string, readonly string[] | null>
type Text = Record<string, string>
export type Generate = ((
  instructions: string,
  input: string,
  fields: Fields,
  temperature?: number,
  verify?: (draft: Text) => Text,
  mode?: 'normal' | 'batch',
) => Promise<(Text & { provider: Provider }) | null>) & { canBatch?: () => boolean }

export function createModel(env = process.env, request = fetch): Generate {
  const key = env.GEMINI_API_KEY?.trim()
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  const ollama = env.OLLAMA_URL || 'http://127.0.0.1:11439'
  // All tasks in this server share one rolling minute and one UTC-day counter.
  function limit(value: string | undefined, name: string) {
    if (!value?.trim()) return Infinity
    const n = Number(value)
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid ' + name)
    return n
  }
  const perMinute = limit(env.GEMINI_RPM, 'GEMINI_RPM')
  const perDay = limit(env.GEMINI_DAILY_LIMIT, 'GEMINI_DAILY_LIMIT')
  const recent: number[] = []
  let day = 0
  let requests = 0
  let retryAfter = 0
  let localRetryAfter = 0
  function available() {
    const now = Date.now()
    if (!key || env.AI_PROVIDER === 'ollama' || now < retryAfter) return false
    const today = Math.floor(now / 86400000)
    if (today !== day) {
      requests = 0
      day = today
    }
    while (recent.length && recent[0] <= now - 60000) recent.shift()
    return requests < perDay && recent.length < perMinute
  }

  const generate: Generate = async (
    instructions,
    input,
    fields,
    temperature = 0,
    verify,
    mode = 'normal',
  ) => {
    const names = Object.keys(fields)
    const plain = names.length === 1 && fields[names[0]] === null
    const schema = {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(fields).map(([name, values]) => [
          name,
          values ? { type: 'string', enum: values } : { type: 'string' },
        ]),
      ),
      required: names,
    }

    function parse(text: string, provider: Provider) {
      const data = plain ? { [names[0]]: text } : JSON.parse(text)
      const draft: Text = {}
      for (const name of names) {
        const value = data?.[name]
        // Keep the rest of a batch when one field is missing. The worker
        // validates each field independently before saving it.
        if (mode === 'batch' && (typeof value !== 'string' || !value.trim())) continue
        if (
          typeof value !== 'string' ||
          !value.trim() ||
          (fields[name] && !fields[name].includes(value))
        )
          throw Error('Invalid model response')
        draft[name] = value.trim()
      }
      return { ...(verify ? verify(draft) : draft), provider }
    }

    if (key && available()) {
      requests++
      if (perMinute !== Infinity) recent.push(Date.now())
      try {
        const response = await request(
          'https://generativelanguage.googleapis.com/v1beta/models/' +
            encodeURIComponent(model) +
            ':generateContent',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            signal: AbortSignal.timeout(6000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: instructions }] },
              contents: [{ role: 'user', parts: [{ text: input }] }],
              generationConfig: {
                temperature,
                maxOutputTokens: 512,
                ...(!plain && { responseMimeType: 'application/json', responseJsonSchema: schema }),
              },
            }),
          },
        )
        if (!response.ok) {
          if (response.status === 429) {
            const hint = response.headers.get('retry-after')
            const now = Date.now()
            const until =
              hint && /^\d+$/.test(hint) ? now + Number(hint) * 1000 : Date.parse(hint || '')
            retryAfter = Math.max(retryAfter, now + 60000, Number.isFinite(until) ? until : 0)
          }
          throw Error('Gemini unavailable')
        }
        const data = await response.json()
        const candidate = data.candidates?.[0]
        if (
          data.promptFeedback?.blockReason ||
          ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(candidate?.finishReason)
        )
          return null
        if (candidate?.finishReason !== 'STOP') throw Error('Incomplete response')
        return parse(candidate.content.parts.at(-1).text, 'Gemini')
      } catch {
        // A failed batch must not trigger eight more immediate Gemini requests.
        if (mode === 'batch') retryAfter = Math.max(retryAfter, Date.now() + 10000)
        // Never log user input or credentials.
      }
    }

    // A grouped Gemini request is split back into individual jobs by the worker.
    if (mode === 'batch' || Date.now() < localRetryAfter) throw Error('Provider unavailable')
    const signal = AbortSignal.timeout(8000)
    async function local(system: string, content: string, structured: boolean, heat: number) {
      const response = await request(new URL('/api/chat', ollama), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          model: env.OLLAMA_MODEL || 'qwen2.5:0.5b',
          stream: false,
          ...(structured && { format: schema }),
          options: { temperature: heat, num_predict: 180 },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content },
          ],
        }),
      }).catch((error) => {
        localRetryAfter = Date.now() + 10000
        throw error
      })
      if (!response.ok) throw Error('Ollama unavailable')
      const data = await response.json()
      if (data.done_reason === 'length') throw Error('Incomplete response')
      return data.message.content as string
    }
    // Small local models mix figures across sections. Generate each recap
    // highlight in isolation under one shared deadline.
    if (names.length > 1 && names.every((name) => fields[name] === null)) {
      const sections = JSON.parse(input)
      const output: Text = {}
      for (const name of names) {
        output[name] = await local(
          name === 'bowling'
            ? 'Report the cricket bowling figures in a short sentence. Keep the bowler name and exact wickets/runs notation. No other details.'
            : 'Write one short cricket ' +
                name +
                ' sentence from only these facts. Keep exact figures as digits. No other details.',
          JSON.stringify(sections[name]),
          false,
          0,
        )
      }
      return parse(JSON.stringify(output), 'Ollama')
    }
    const text = await local(instructions, input, !plain, Math.min(temperature, 0.15))
    try {
      return parse(text, 'Ollama')
    } catch (error) {
      if (!plain || !verify) throw error
      const retry = await local(
        names[0] === 'commentary' && !/\d/.test(input)
          ? 'Describe this cricket event in at most nine words. No numbers. Mention the name and outcome only.'
          : 'State only the provided cricket facts in a short sentence. Keep the exact name, outcome and digits. If information is unavailable, politely decline.',
        input,
        false,
        0,
      )
      return parse(retry, 'Ollama')
    }
  }
  generate.canBatch = available
  return generate
}
