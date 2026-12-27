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
) => Promise<(Text & { provider: Provider }) | null>) & {
  batchSize?: (watching: boolean) => number
}

// Share each provider's quota across tasks without pausing the other providers.
function cloudBudget(env: NodeJS.ProcessEnv, provider: 'GEMINI' | 'GROQ') {
  function limit(name: string, fallback = Infinity) {
    const value = env[name]
    if (!value?.trim()) return fallback
    const n = Number(value)
    if (!Number.isSafeInteger(n) || n < 0) throw Error('Invalid ' + name)
    return n
  }
  const freeGroq =
    provider === 'GROQ' &&
    (!env.GROQ_MODEL?.trim() || env.GROQ_MODEL.trim() === 'openai/gpt-oss-20b')
  const perMinute = limit(provider + '_RPM', freeGroq ? 10 : Infinity)
  // Protect interactive traffic from simulator, recap and recovery bursts.
  const backgroundLimit = provider === 'GROQ' ? Math.ceil(perMinute * 0.6) : perMinute
  const dailyReserve =
    provider === 'GROQ' ? limit('GROQ_INTERACTIVE_RESERVE', freeGroq ? 10 : 0) : 0
  let reserveUntil = 0
  function observe(headers: Headers) {
    const remaining = headers.get('x-ratelimit-remaining-requests')
    if (remaining === null || !dailyReserve) return
    // Refresh from interactive requests or a periodic probe as the bucket refills.
    reserveUntil = Number(remaining) <= dailyReserve ? Date.now() + 15 * 60000 : 0
  }
  const perDay = limit(provider + '_DAILY_LIMIT')
  const recent: number[] = []
  let day = 0
  let requests = 0
  let retryAfter = 0
  function available(background = false) {
    const now = Date.now()
    if (env.AI_PROVIDER === 'ollama' || now < retryAfter) return false
    const today = Math.floor(now / 86400000)
    if (today !== day) {
      requests = 0
      day = today
    }
    while (recent.length && recent[0] <= now - 60000) recent.shift()
    if (background && (now < reserveUntil || recent.length >= backgroundLimit)) return false
    return requests < perDay && recent.length < perMinute
  }
  function take(background = false) {
    if (!available(background)) return false
    requests++
    if (perMinute !== Infinity) recent.push(Date.now())
    return true
  }
  function pause(ms: number) {
    retryAfter = Math.max(retryAfter, Date.now() + ms)
  }
  async function unavailable(response: Response) {
    if (response.status === 429) {
      const hint = response.headers.get('retry-after') || ''
      const delay = /^\d+$/.test(hint) ? Number(hint) * 1000 : Date.parse(hint) - Date.now()
      const minimum = provider === 'GEMINI' ? 60000 : 1000
      pause(Number.isFinite(delay) ? Math.max(minimum, delay) : 60000)
      // Gemini may send its daily reset only in the google.rpc.RetryInfo body.
      if (provider === 'GEMINI') {
        const data = await response.json().catch(() => null)
        const details = data?.error?.details
        if (Array.isArray(details)) {
          for (const detail of details) {
            const match = /^(\d+(?:\.\d+)?)s$/.exec(detail?.retryDelay)
            if (match) pause(Math.ceil(Number(match[1]) * 1000))
          }
        }
      }
    } else if ([401, 403, 404].includes(response.status)) pause(60000)
    throw Error('Cloud model unavailable')
  }
  return { available, take, pause, unavailable, observe }
}

export function createModel(env = process.env, request = fetch, { hosted = false } = {}): Generate {
  const key = env.GEMINI_API_KEY?.trim()
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  const groqKey = env.GROQ_API_KEY?.trim()
  const groqModel = env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b'
  const gemini = cloudBudget(env, 'GEMINI')
  const groq = cloudBudget(env, 'GROQ')
  const ollama = env.OLLAMA_URL?.trim() || (hosted ? '' : 'http://127.0.0.1:11439')
  let localRetryAfter = 0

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

    // Both interactive clients give up after 16 seconds. Keep the complete
    // provider chain inside 14 seconds and leave time for HTTP and database work.
    const deadline = Date.now() + 14000
    function timeout(maxMs: number) {
      return AbortSignal.timeout(Math.max(0, Math.min(maxMs, deadline - Date.now())))
    }

    if (key && gemini.take()) {
      try {
        const response = await request(
          'https://generativelanguage.googleapis.com/v1beta/models/' +
            encodeURIComponent(model) +
            ':generateContent',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            redirect: 'error',
            signal: timeout(6000),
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
        if (!response.ok) await gemini.unavailable(response)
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
        // Do not flood the provider with individual retries after a failed batch.
        if (mode === 'batch') gemini.pause(10000)
      }
    }

    const background = !('answer' in fields || 'verdict' in fields)
    if (groqKey && groq.take(background)) {
      try {
        const strict = /^openai\/gpt-oss-(20|120)b$/.test(groqModel)
        const format = strict
          ? {
              type: 'json_schema',
              json_schema: {
                name: 'match_response',
                strict: true,
                schema: { ...schema, additionalProperties: false },
              },
            }
          : { type: 'json_object' }
        const system =
          plain || strict
            ? instructions
            : instructions +
              ' Return only a JSON object matching this schema: ' +
              JSON.stringify(schema)
        const response = await request('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + groqKey },
          signal: timeout(5000),
          body: JSON.stringify({
            model: groqModel,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: input },
            ],
            temperature,
            max_completion_tokens: plain ? 512 : 1024,
            ...(strict && { reasoning_effort: 'low', include_reasoning: false }),
            ...(!plain && { response_format: format }),
          }),
        })
        groq.observe(response.headers)
        if (!response.ok) await groq.unavailable(response)
        const data = await response.json()
        const choice = data.choices?.[0]
        if (choice?.finish_reason === 'content_filter' || choice?.message?.refusal) return null
        if (choice?.finish_reason !== 'stop') throw Error('Incomplete response')
        return parse(choice.message.content, 'Groq')
      } catch {
        if (mode === 'batch') groq.pause(10000)
      }
    }

    // The worker splits failed cloud batches into individual local jobs.
    if (mode === 'batch' || !ollama || Date.now() < localRetryAfter)
      throw Error('Provider unavailable')
    const signal = timeout(8000)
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
  generate.batchSize = (watching) => {
    if (key && gemini.available()) return watching ? 1 : 8
    // At one ball every 2.5 s, four per call leaves room for interactive requests.
    if (groqKey && groq.available(true)) return watching ? 4 : 8
    return 1
  }
  return generate
}
