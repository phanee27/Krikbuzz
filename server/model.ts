// Each task defines the permitted values for each field. Validate them again
// locally so even a provider that ignores its JSON schema cannot add facts.
export type Choices = Record<string, readonly string[]>
export type Generate = (
  instructions: string,
  input: string,
  choices: Choices,
  temperature?: number,
) => Promise<Record<string, string> | null>

export function createModel(env = process.env, request = fetch): Generate {
  const key = env.GEMINI_API_KEY
  const model = env.GEMINI_MODEL || 'gemini-3.1-flash-lite'
  const ollama = env.OLLAMA_URL || 'http://127.0.0.1:11439'

  return async (instructions, input, choices, temperature = 0) => {
    const fields = Object.entries(choices)
    const schema = {
      type: 'object',
      properties: Object.fromEntries(
        fields.map(([name, values]) => [name, { type: 'string', enum: values }]),
      ),
      required: Object.keys(choices),
    }

    function parse(text: string) {
      const data = JSON.parse(text)
      if (fields.some(([key, allowed]) => !allowed.includes(data?.[key]))) {
        throw Error('Unverified model output')
      }
      return Object.fromEntries(fields.map(([key]) => [key, data[key] as string]))
    }

    if (key && env.AI_PROVIDER !== 'ollama') {
      try {
        const response = await request(
          'https://generativelanguage.googleapis.com/v1beta/models/' +
            encodeURIComponent(model) +
            ':generateContent',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            signal: AbortSignal.timeout(4000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: instructions }] },
              contents: [{ role: 'user', parts: [{ text: input }] }],
              generationConfig: {
                temperature,
                responseMimeType: 'application/json',
                responseJsonSchema: schema,
              },
            }),
          },
        )
        if (!response.ok) throw Error('Gemini unavailable')
        const data = await response.json()
        const candidate = data.candidates?.[0]
        // A provider safety stop is final. Only failures fall back to Ollama.
        if (
          data.promptFeedback?.blockReason ||
          ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(candidate?.finishReason)
        )
          return null
        if (candidate?.finishReason !== 'STOP') throw Error('Incomplete response')
        return parse(candidate.content.parts.at(-1).text)
      } catch {
        // Invalid or incomplete output is also a failed generation.
      }
    }

    const response = await request(new URL('/api/chat', ollama), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: env.OLLAMA_MODEL || 'qwen2.5:0.5b',
        stream: false,
        format: schema,
        options: { temperature, num_predict: 192 },
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: input },
        ],
      }),
    })
    if (!response.ok) throw Error('Ollama unavailable')
    return parse((await response.json()).message.content)
  }
}
