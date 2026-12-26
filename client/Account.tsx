import { useEffect, useImperativeHandle, useRef, useState, type SubmitEvent, type Ref } from 'react'
import type { User } from '../shared/auth.ts'

type Mode = 'login' | 'signup' | 'profile'

async function auth(
  action: 'me' | 'login' | 'signup' | 'logout',
  body?: FormData,
): Promise<User | null> {
  const response = await fetch('/api/auth/' + action, {
    method: action === 'me' ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Krikbuzz': 'web' },
    body: body ? JSON.stringify(Object.fromEntries(body)) : undefined,
    signal: AbortSignal.timeout(10000),
  })
  if (
    response.status === 204 ||
    (response.status === 401 && (action === 'me' || action === 'logout'))
  )
    return null
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Please try again.')
  return result.user
}

type Props = { user: User | null; setUser: (user: User | null) => void; loginRef: Ref<() => void> }

export function Account({ user, setUser, loginRef }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<Mode>('login')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const signup = mode === 'signup'

  useEffect(() => {
    auth('me')
      .then(setUser)
      .catch(() => setError('Couldn’t check your session.'))
      .finally(() => setBusy(false))
  }, [setUser])

  useImperativeHandle(loginRef, () => () => open('login'))

  function open(next: Mode) {
    setMode(next)
    setError('')
    setVisible(false)
    dialog.current?.showModal()
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const current =
        mode === 'profile'
          ? await auth('logout')
          : await auth(mode, new FormData(event.currentTarget))
      setUser(current)
      dialog.current?.close()
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'Error'
          ? err.message
          : 'Connection failed. Please try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="flex items-center gap-1 text-sm font-bold sm:gap-3">
        {user ? (
          <button
            className="flex items-center gap-2 rounded-full py-1.5 pr-2 hover:bg-white/10"
            onClick={() => open('profile')}
            aria-label={`Account for ${user.name}`}
          >
            <span className="grid size-9 place-items-center rounded-full bg-lime uppercase text-navy">
              {Array.from(user.name)[0]}
            </span>
            <span className="max-w-16 truncate min-[380px]:max-w-24 sm:max-w-48">{user.name}</span>
            <svg aria-hidden="true" width="12" height="8" viewBox="0 0 12 8">
              <path d="m1 1 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
        ) : (
          <>
            <button
              className="min-h-11 px-2 hover:text-lime sm:px-4"
              disabled={busy}
              onClick={() => open('login')}
            >
              Log in
            </button>
            <button
              className="min-h-11 rounded-full bg-lime px-3 text-navy hover:bg-white sm:px-6"
              disabled={busy}
              onClick={() => open('signup')}
            >
              Sign up
            </button>
          </>
        )}
      </div>

      <dialog
        className="account-dialog"
        aria-labelledby="account-heading"
        ref={dialog}
        onCancel={(event) => {
          if (busy) event.preventDefault()
        }}
        onClose={() => {
          dialog.current?.querySelector('form')?.reset()
          setVisible(false)
        }}
      >
        <div className="flex items-center justify-between bg-navy px-6 py-4 text-white">
          <div className="flex items-center gap-2 font-bold italic">
            <img width="22" height="22" src="/ball.svg" alt="" /> Krikbuzz Live
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={() => dialog.current?.close()}
            className="grid size-9 place-items-center rounded-full bg-white/10 hover:bg-white/20"
          >
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20">
              <path d="M3 3l14 14M17 3 3 17" stroke="currentColor" strokeWidth="2" />
            </svg>
          </button>
        </div>
        <form key={mode} onSubmit={submit} className="p-6 sm:p-8">
          <h2 id="account-heading" className="mb-5 text-2xl font-bold tracking-tight">
            {mode === 'profile' ? 'Your account' : signup ? 'Create your account' : 'Welcome back'}
          </h2>
          {mode === 'profile' ? (
            <div className="wrap-anywhere">
              <p className="font-semibold">
                {user?.name}{' '}
                <span className="ml-1 rounded bg-blue-50 px-2 py-1 text-xs font-bold uppercase text-blue-800">
                  {user?.role}
                </span>
              </p>
              <p className="mt-2 text-sm text-slate-600">{user?.email}</p>
            </div>
          ) : (
            <div className="grid gap-4">
              {signup && (
                <label>
                  Display name
                  <input
                    name="name"
                    autoComplete="name"
                    required
                    maxLength={80}
                    placeholder="Your name"
                  />
                </label>
              )}
              <label>
                Email address
                <input
                  name="email"
                  type="email"
                  autoComplete="username"
                  required
                  maxLength={254}
                  placeholder="you@example.com"
                />
              </label>
              <div>
                <label htmlFor="password">Password</label>
                <div className="relative">
                  <input
                    id="password"
                    name="password"
                    type={visible ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete={signup ? 'new-password' : 'current-password'}
                    className="pr-18"
                    placeholder={signup ? '8+ characters' : 'Your password'}
                  />
                  <button
                    type="button"
                    onClick={() => setVisible(!visible)}
                    aria-label={visible ? 'Hide password' : 'Show password'}
                    className="absolute right-0 top-1 h-12 px-4 text-xs font-bold text-blue-800"
                  >
                    {visible ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-4 text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            className="mt-6 min-h-12 w-full rounded-full bg-lime font-bold hover:brightness-95 disabled:opacity-60"
            disabled={busy}
            type="submit"
          >
            {busy
              ? 'Please wait…'
              : mode === 'profile'
                ? 'Log out'
                : signup
                  ? 'Create account'
                  : 'Log in'}
          </button>
          {mode !== 'profile' && (
            <p className="mt-5 text-center text-sm text-slate-600">
              {signup ? 'Already registered?' : 'New to Krikbuzz?'}{' '}
              <button
                type="button"
                className="font-bold text-blue-800 hover:underline"
                disabled={busy}
                onClick={() => open(signup ? 'login' : 'signup')}
              >
                {signup ? 'Log in' : 'Sign up'}
              </button>
            </p>
          )}
        </form>
      </dialog>
    </>
  )
}
