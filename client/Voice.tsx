import { Mic, Square, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string
  start(): void
  abort(): void
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
  onerror: (event: { error: string }) => void
  onend: () => void
}
type VoiceWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}
const browser = window as VoiceWindow
const Recognizer = browser.SpeechRecognition ?? browser.webkitSpeechRecognition

export function useVoice(ask: (question: string) => void, setError: (error: string) => void) {
  const current = useRef<Recognition | null>(null)
  const [listening, setListening] = useState(false)
  function cancel() {
    const session = current.current
    current.current = null
    session?.abort()
    setListening(false)
  }
  useEffect(
    () => () => {
      const session = current.current
      current.current = null
      session?.abort()
    },
    [],
  )

  function listen() {
    if (current.current) return cancel()
    if (!Recognizer) return
    setError('')
    try {
      const session = new Recognizer()
      current.current = session
      session.lang = 'en-IN'
      session.onresult = (event) => {
        if (current.current !== session) return
        const question = event.results[0]?.[0]?.transcript.trim()
        cancel()
        if (question && question.length <= 240) ask(question)
        else setError('Try a shorter question or type it.')
      }
      session.onerror = (event) => {
        if (current.current !== session) return
        cancel()
        setError(
          event.error === 'not-allowed'
            ? 'Microphone permission denied. You can still type your question.'
            : 'Voice input failed. Try again or type your question.',
        )
      }
      session.onend = () => {
        if (current.current !== session) return
        current.current = null
        setListening(false)
        setError('No speech detected. Try again or type your question.')
      }
      window.speechSynthesis?.cancel()
      setListening(true)
      session.start()
    } catch {
      current.current = null
      setListening(false)
      setError('Voice input is unavailable. Please type your question.')
    }
  }
  const button = Recognizer && (
    <button
      type="button"
      title={listening ? 'Cancel voice input' : 'Ask by voice'}
      aria-label={listening ? 'Cancel voice input' : 'Ask by voice'}
      aria-pressed={listening}
      className="grid size-11 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-800 aria-pressed:bg-rose-100 aria-pressed:text-rose-800"
      onClick={listen}
    >
      {listening ? <Square size={17} fill="currentColor" /> : <Mic size={19} />}
    </button>
  )
  return { listening, button }
}

export function ReadAnswer({ text }: { text: string }) {
  const [playing, setPlaying] = useState(false)
  useEffect(() => () => window.speechSynthesis?.cancel(), [])
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return null
  function read() {
    window.speechSynthesis.cancel()
    if (playing) return setPlaying(false)
    const voice = new SpeechSynthesisUtterance(text)
    voice.lang = 'en-IN'
    voice.onend = voice.onerror = () => setPlaying(false)
    setPlaying(true)
    window.speechSynthesis.speak(voice)
  }
  return (
    <button
      type="button"
      onClick={read}
      className="flex min-h-9 items-center gap-1 text-xs font-semibold text-violet-800"
    >
      {playing ? <Square size={14} /> : <Volume2 size={15} />}{' '}
      {playing ? 'Stop reading' : 'Read aloud'}
    </button>
  )
}
