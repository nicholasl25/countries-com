import { User, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  authEnabled,
  resetPassword,
  signInWithPassword,
  signUpWithPassword,
  useAuth,
} from '../auth'
import { routeGame, routeHref, useRoute } from '../router'

type AuthView = 'signin' | 'signup' | 'forgot'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Profile control in the mast. Signed-in → Account page; signed-out → sign-in modal. */
export function AuthMenu() {
  const { ready, user } = useAuth()
  const route = useRoute()
  const [open, setOpen] = useState(false)
  const titleId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const onAccount = route.page === 'account'

  if (!authEnabled) return null
  if (!ready) {
    return <div className="auth-trigger auth-trigger-loading" aria-hidden="true" />
  }

  if (user) {
    return (
      <div className="auth-menu">
        <a
          className={`auth-trigger is-signed-in${onAccount ? ' is-open' : ''}`}
          href={routeHref({ page: 'account', game: routeGame(route) })}
          aria-label="Account"
          aria-current={onAccount ? 'page' : undefined}
        >
          <User aria-hidden="true" className="auth-trigger-icon" strokeWidth={2} />
        </a>
      </div>
    )
  }

  return (
    <div className="auth-menu">
      <button
        ref={triggerRef}
        type="button"
        className={`auth-trigger${open ? ' is-open' : ''}`}
        aria-label="Sign in"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <User aria-hidden="true" className="auth-trigger-icon" strokeWidth={2} />
      </button>
      {open && (
        <AuthModal
          titleId={titleId}
          onClose={() => {
            setOpen(false)
            window.setTimeout(() => triggerRef.current?.focus(), 0)
          }}
        />
      )}
    </div>
  )
}

function AuthModal({ titleId, onClose }: { titleId: string; onClose: () => void }) {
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
  }, [onClose])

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
        <AuthForms titleId={titleId} />
      </div>
    </div>
  )
}

type AuthFormsProps = {
  titleId: string
  /** When true, skip dialog-specific chrome assumptions (used on /account). */
  embedded?: boolean
}

export function AuthForms({ titleId, embedded = false }: AuthFormsProps) {
  const route = useRoute()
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
    view === 'signup'
      ? 'Create account'
      : view === 'forgot'
        ? 'Reset password'
        : routeGame(route) === 'capitals'
          ? 'Sign in to Countries-Cap'
          : 'Sign in to Countries-CoM'

  return (
    <div className={embedded ? 'auth-embedded' : undefined}>
      <h2 id={titleId} className={embedded ? 'account-auth-title' : 'auth-title'}>
        {title}
      </h2>

      <form className="auth-form" onSubmit={(e) => void onSubmit(e)}>
        <label className="auth-field-label" htmlFor={`${titleId}-email`}>
          Email
        </label>
        <input
          id={`${titleId}-email`}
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
            <label className="auth-field-label" htmlFor={`${titleId}-password`}>
              Password
            </label>
            <input
              id={`${titleId}-password`}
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
          <a href={routeHref({ page: 'about', game: routeGame(route) })}>About</a> page and data practices.
        </p>
      </div>
    </div>
  )
}
