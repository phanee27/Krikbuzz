import { Bell, BellRing, Download, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type Prompt = Event & { prompt: () => Promise<unknown> }
export function InstallApp() {
  const [prompt, setPrompt] = useState<Prompt>()
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches)
  const [help, setHelp] = useState(false)
  useEffect(() => {
    function ready(event: Event) {
      event.preventDefault()
      setPrompt(event as Prompt)
    }
    function done() {
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', ready)
    window.addEventListener('appinstalled', done)
    return () => {
      window.removeEventListener('beforeinstallprompt', ready)
      window.removeEventListener('appinstalled', done)
    }
  }, [])
  if (installed || !window.isSecureContext) return null
  return (
    <div className="mt-5 text-sm text-slate-600">
      <button
        className="flex min-h-11 items-center gap-2 font-semibold text-blue-800"
        onClick={() => {
          if (!prompt) return setHelp(!help)
          void prompt.prompt().catch(() => setHelp(true))
          setPrompt(undefined)
        }}
      >
        <Download size={16} />
        Install Krikbuzz Live
      </button>
      {help && (
        <p role="status">
          In your browser menu, choose Install app or Add to Home Screen if available. On iPhone,
          use Share in Safari.
        </p>
      )}
    </div>
  )
}

const path = '/api/matches/demo/alerts'
const supported =
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function change(
  action: 'status' | 'enable' | 'disable',
  sub: PushSubscription,
  game: number,
) {
  const response = await fetch(path + (action === 'status' ? '/status' : ''), {
    method: action === 'disable' ? 'DELETE' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Krikbuzz': 'web' },
    body: JSON.stringify({ subscription: sub.toJSON(), game }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw Error()
  return action === 'status' && (await response.json()).game === game
}

type Props = { game: number; loggedIn: boolean; onLogin: () => void }

export function WicketAlerts({ game, loggedIn, onLogin }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [manager, setManager] = useState<PushManager>()
  const [key, setKey] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!supported) return
    let done = false
    async function load() {
      const response = await fetch(path, { signal: AbortSignal.timeout(6000) })
      if (!response.ok) throw Error()
      const { publicKey } = await response.json()
      if (!publicKey) return setError('Wicket alerts are not configured on this server.')
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<never>((_, reject) => setTimeout(reject, 8000)),
      ])
      if (done) return
      const push = registration.pushManager
      const sub = await push.getSubscription()
      const active = sub && (await change('status', sub, game))
      if (done) return
      setManager(push)
      setKey(publicKey)
      setEnabled(!!active)
    }
    void load().catch(() => {
      if (!done) setError('Could not load alerts. Reload the page to retry.')
    })
    return () => {
      done = true
    }
  }, [game])

  async function toggle() {
    if (busy || !manager) return
    if (!enabled && !loggedIn) {
      dialog.current?.close()
      onLogin()
      return
    }
    setBusy(true)
    setError('')
    try {
      if (enabled) {
        const sub = await manager.getSubscription()
        if (sub) {
          await change('disable', sub, game)
          await sub.unsubscribe().catch(() => false)
        }
        setEnabled(false)
      } else {
        const permission = await Notification.requestPermission()
        if (permission !== 'granted') {
          setError('Notifications are off. Allow them in your browser settings to get alerts.')
          return
        }
        const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'))
        const applicationServerKey = Uint8Array.from(raw, (c) => c.charCodeAt(0))
        const sub = await manager.subscribe({ userVisibleOnly: true, applicationServerKey })
        await change('enable', sub, game)
        setEnabled(true)
      }
      dialog.current?.close()
    } catch {
      setError(
        'Could not update alerts. Check your connection and browser permissions, then retry.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        className="wicket-toggle"
        aria-label="Wicket alerts"
        aria-pressed={enabled}
        title="Wicket alerts"
        onClick={() => dialog.current?.showModal()}
      >
        {enabled ? <BellRing size={17} /> : <Bell size={17} />}
        <b className="max-sm:hidden">{enabled ? 'Alerts on' : 'Wicket alerts'}</b>
      </button>
      <dialog
        className="account-dialog p-5 text-left sm:p-6"
        ref={dialog}
        aria-labelledby="alert-heading"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold" id="alert-heading">
            Wicket alerts
          </h2>
          <button
            className="grid size-10 place-items-center rounded-full bg-slate-100"
            aria-label="Close alerts"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <p className="my-4 text-sm font-normal text-slate-700">
          {supported
            ? 'Get a notification on this device for each wicket, even with the tab closed. Alerts stop when this simulated game ends.'
            : 'Push notifications are unavailable here. Try a supported browser over HTTPS. On iPhone, open the app from your Home Screen.'}
        </p>
        {error && (
          <p role="status" className="mb-4 text-sm text-red-800">
            {error}
          </p>
        )}
        {supported && (
          <button
            className="min-h-11 w-full rounded-xl bg-navy text-sm font-bold text-white disabled:opacity-60"
            disabled={busy || !manager}
            onClick={toggle}
          >
            {busy
              ? 'Updating…'
              : enabled
                ? 'Turn off alerts'
                : !loggedIn
                  ? 'Log in for alerts'
                  : 'Notify me this game'}
          </button>
        )}
      </dialog>
    </>
  )
}
