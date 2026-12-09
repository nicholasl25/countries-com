import { User, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { api, type MyScores } from '../api'
import {
  accessToken,
  authEnabled,
  resetPassword,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  useAuth,
} from '../auth'
import { MAX_ROUND_SCORE, formatDay } from '../daily'
import { routeHref } from '../router'

type AuthView = 'signin' | 'signup' | 'forgot'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Profile control in the mast: opens a centered account modal. Hidden without Supabase. */
export function AuthMenu() {
  const { ready, user } = useAuth()
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)

  if (!authEnabled) return null
  if (!ready) {
    return <div className="auth-trigger auth-trigger-loading" aria-hidden="true" />
  }

  return (
    <div className="auth-menu">
      <button
        ref={triggerRef}
        type="button"
        className={`auth-trigger${open ? ' is-open' : ''}${user ? ' is-signed-in' : ''}`}
        aria-label={user ? 'Account and score history' : 'Sign in'}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <User aria-hidden="true" className="auth-trigger-icon" strokeWidth={2} />
      </button>
      {open && (
        <AuthModal
          titleId={titleId}
          signedIn={Boolean(user)}
          email={user?.email ?? null}
          onClose={() => {
            setOpen(false)
            // Return focus after the dialog unmounts.
            window.setTimeout(() => triggerRef.current?.focus(), 0)
          }}
        />
      )}
    </div>
  )
}

type ModalProps = {
  titleId: string
  signedIn: boolean
  email: string | null
  onClose: () => void
}

function AuthModal({ titleId, signedIn, email, onClose }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const panel = panelRef.current
    if (!panel) return
    const root = panel
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    function focusables(): HTMLElement[] {
      return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      )
    }

    const initial = focusables()
    ;(initial.find((el) => el.tagName === 'INPUT') ?? initial[0])?.focus()

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key !== 'Tab') return
      const nodes = focusables()
      if (nodes.length === 0) return
      const first = nodes[0]
      const last = nodes[nodes.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }

    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose, signedIn])

  return (
    <div className="auth-modal" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panelRef}
        className="auth-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <button type="button" className="auth-close" aria-label="Close" onClick={onClose}>
          <X aria-hidden="true" strokeWidth={2} />
        </button>
        {signedIn ? (
          <AccountPanel titleId={titleId} email={email} onClose={onClose} />
        ) : (
          <AuthForms titleId={titleId} />
        )}
      </div>
    </div>
  )
}

function AuthForms({ titleId }: { titleId: string }) {
  const [view, setView] = useState<AuthView>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function switchView(next: AuthView) {
    setView(next)
    setMessage(null)
    setError(null)
    setPassword('')
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setMessage(null)

    if (view === 'forgot') {
      const { error: err } = await resetPassword(email)
      setBusy(false)
      if (err) {
        setError(err)
        return
      }
      setMessage('Check your email for a password reset link.')
      return
    }

    if (view === 'signup') {
      const { error: err, needsConfirm } = await signUpWithPassword(email, password)
      setBusy(false)
      if (err) {
        setError(err)
        return
      }
      if (needsConfirm) {
        setMessage('Account created. Check your email to confirm, then sign in.')
        setView('signin')
        setPassword('')
        return
      }
      return
    }

    const { error: err } = await signInWithPassword(email, password)
    setBusy(false)
    if (err) setError(err)
  }

  const title =
    view === 'signup' ? 'Create account' : view === 'forgot' ? 'Reset password' : 'Sign in to Countries.CoM'

  return (
    <>
      <h2 id={titleId} className="auth-title">
        {title}
      </h2>

      <form className="auth-form" onSubmit={(e) => void onSubmit(e)}>
        <label className="auth-field-label" htmlFor="auth-email">
          Email
        </label>
        <input
          id="auth-email"
          className="auth-input"
          type="email"
          name="email"
          autoComplete="email"
          required
          placeholder="Email address"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={busy}
        />

        {view !== 'forgot' && (
          <>
            <label className="auth-field-label" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              className="auth-input"
              type="password"
              name="password"
              autoComplete={view === 'signup' ? 'new-password' : 'current-password'}
              required
              minLength={6}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
            />
          </>
        )}

        <button type="submit" className="btn btn-primary auth-submit" disabled={busy}>
          {busy
            ? 'Please wait…'
            : view === 'signup'
              ? 'Create account'
              : view === 'forgot'
                ? 'Send reset link'
                : 'Sign in'}
        </button>
      </form>

      {error && (
        <p className="auth-msg is-error" role="status">
          {error}
        </p>
      )}
      {message && (
        <p className="auth-msg" role="status">
          {message}
        </p>
      )}

      <div className="auth-footer">
        {view === 'signin' && (
          <>
            <button type="button" className="auth-text-btn" onClick={() => switchView('forgot')}>
              Forgot password?
            </button>
            <p className="auth-switch">
              Don&apos;t have an account?{' '}
              <button type="button" className="auth-text-btn is-accent" onClick={() => switchView('signup')}>
                Create one
              </button>
            </p>
          </>
        )}
        {view === 'signup' && (
          <p className="auth-switch">
            Already have an account?{' '}
            <button type="button" className="auth-text-btn is-accent" onClick={() => switchView('signin')}>
              Sign in
            </button>
          </p>
        )}
        {view === 'forgot' && (
          <p className="auth-switch">
            <button type="button" className="auth-text-btn is-accent" onClick={() => switchView('signin')}>
              Back to sign in
            </button>
          </p>
        )}
        <p className="auth-legal">
          By creating an account, you agree to our{' '}
          <a href={routeHref({ page: 'about' })}>About</a> page and data practices.
        </p>
      </div>
    </>
  )
}

function AccountPanel({
  titleId,
  email,
  onClose,
}: {
  titleId: string
  email: string | null
  onClose: () => void
}) {
  const [mine, setMine] = useState<MyScores | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const token = await accessToken()
        if (!token) throw new Error('Not signed in.')
        const next = await api.getMyScores(token)
        if (!cancelled) {
          setMine(next)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) {
          setMine(null)
          setError(err instanceof Error ? err.message : 'Could not load scores.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  async function onSignOut() {
    await signOut()
    onClose()
  }

  return (
    <>
      <h2 id={titleId} className="auth-title">
        Your scores
      </h2>
      {email && <p className="auth-lead auth-email-line">{email}</p>}
      {loading && <p className="auth-msg">Loading…</p>}
      {!loading && error && (
        <p className="auth-msg is-error" role="status">
          {error}
        </p>
      )}
      {!loading && !error && mine && (
        <>
          {mine.personalBest != null && (
            <p className="auth-best">
              Best total: <strong>{mine.personalBest}</strong>
            </p>
          )}
          {mine.scores.length === 0 ? (
            <p className="auth-msg">Finish a daily while signed in to start a history.</p>
          ) : (
            <ol className="auth-history">
              {mine.scores.map((s) => (
                <li key={s.date}>
                  <span>{formatDay(s.date)}</span>
                  <span className="auth-history-total">
                    {s.total}/{s.rounds * MAX_ROUND_SCORE}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      <button type="button" className="btn auth-signout" onClick={() => void onSignOut()}>
        Sign out
      </button>
    </>
  )
}
