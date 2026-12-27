import { useVoice, ReadAnswer } from './Voice.tsx'
import { useState, type SubmitEvent } from 'react'
import { ArrowUp, NotebookText, Sparkles } from 'lucide-react'
import type { Answer, Summary } from '../shared/insights.ts'

export function AskMatch({ connected, chasing }: { connected: boolean; chasing: boolean }) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<(Answer & { question: string }) | null>(null)
  async function ask(question: string) {
    if (!question.trim() || busy || !connected) return
    setError('')
    setBusy(true)
    setResult(null)
    setDraft(question)
    try {
      const response = await fetch('/api/matches/demo/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
        signal: AbortSignal.timeout(16000),
      })
      if (response.status === 429) {
        setError('Too many questions. Please try again in a minute.')
        return
      }
      if (response.status === 503) {
        setError('No verified AI response is available right now. Please retry.')
        return
      }
      if (!response.ok) throw Error()
      const data: Answer = await response.json()
      setResult({ ...data, question })
      setDraft('')
    } catch {
      setError('Couldn’t check the scorecard. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const { listening, button } = useVoice(ask, setError)
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!listening) void ask(draft.trim())
  }

  const suggestions = [
    ['Top scorer', 'Who is the top scorer?'],
    ['Most wickets', 'Who has taken the most wickets?'],
    chasing
      ? ['Chase', 'How many runs are needed to win?']
      : ['Run rate', 'What is the current run rate?'],
  ]
  return (
    <section className="panel" aria-label="Ask the match">
      <div className="panel-title">
        <h2>
          <Sparkles size={19} className="text-violet-700" /> Ask the match
        </h2>
      </div>
      <div className="px-4 pb-4 sm:px-[22px] sm:pb-5">
        <div className="mb-3 flex flex-wrap gap-1.5">
          {suggestions.map(([label, question]) => (
            <button
              className="rounded-full bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-100 disabled:opacity-60"
              key={label}
              onClick={() => ask(question)}
              disabled={busy || listening || !connected}
            >
              {label}
            </button>
          ))}
        </div>
        <form className="flex items-center gap-2" onSubmit={submit}>
          <input
            className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 px-3 text-base"
            type="text"
            aria-label="Match question"
            placeholder={connected ? 'Who is on strike?' : 'Waiting for connection…'}
            maxLength={240}
            value={draft}
            readOnly={busy || listening}
            onChange={(e) => {
              setDraft(e.target.value)
              setError('')
            }}
          />
          {!busy && connected && button}
          <button
            aria-label="Ask question"
            disabled={busy || listening || !draft.trim() || !connected}
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-violet-700 text-white hover:bg-violet-800 disabled:bg-slate-200 disabled:text-slate-600"
          >
            <ArrowUp size={19} />
          </button>
        </form>
        <div role="status" className="text-sm">
          {listening && (
            <p className="mt-3 text-violet-800">
              Listening… Your question will be sent when you finish speaking.
            </p>
          )}
          {busy && <p className="mt-3 text-slate-600">Checking the scorecard…</p>}
          {error && <p className="mt-3 text-red-700">{error}</p>}
          {result && (
            <div className="mt-3 rounded-xl bg-violet-50 p-3 wrap-anywhere">
              <p className="text-xs font-semibold text-violet-800">{result.question}</p>
              <p data-refused={result.refused} className="my-1.5 font-medium">
                {result.answer}
              </p>
              <p className="text-xs text-slate-600">
                {result.provider} · Scorecard through delivery {result.seq}
              </p>
              {!listening && <ReadAnswer text={result.answer} />}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

export function Recap({ summary }: { summary: Summary }) {
  return (
    <section className="panel" aria-label="Latest innings summary">
      <div className="panel-title">
        <h2>
          <NotebookText size={19} className="text-blue-700" />
          Last innings
        </h2>
        {summary.ai && (
          <span className="flex items-center gap-1 text-xs font-semibold text-violet-700">
            <Sparkles size={14} />
            {summary.provider} recap
          </span>
        )}
      </div>
      <div className="px-4 pb-5 sm:px-[22px]">
        <p className="text-sm font-bold">
          {summary.team} · {summary.score}
        </p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-slate-700 marker:font-bold marker:text-blue-700">
          {summary.highlights.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </div>
    </section>
  )
}
