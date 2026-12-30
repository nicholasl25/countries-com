import { useEffect, useMemo, useState } from 'react'
import { api, ApiError, type DailyKind, type MyDailyScore, type MyScores } from '../api'
import { AuthForms } from '../components/AuthMenu'
import { accessToken, signOut, useAuth } from '../auth'
import { formatDay, localDate, MAX_ROUND_SCORE } from '../daily'
import { navigate, routeGame, routeHref, useRoute } from '../router'

function loadError(err: unknown): string {
  if (err instanceof ApiError && err.status != null && err.status >= 500) {
    return 'Could not load scores.'
  }
  if (err instanceof ApiError && err.status === 404) {
    return 'Could not load scores.'
  }
  return err instanceof Error ? err.message : 'Could not load scores.'
}

function scoreByDate(scores: MyDailyScore[]): Map<string, MyDailyScore> {
  return new Map(scores.map((s) => [s.date, s]))
}

const GAMES: { id: DailyKind; label: string }[] = [
  { id: 'com', label: 'CoM Daily' },
  { id: 'capitals', label: 'Capitals Daily' },
]

export function Account() {
  const { ready, user } = useAuth()
  const route = useRoute()
  const game: DailyKind = routeGame(route)
  const capitals = game === 'capitals'
  const [scores, setScores] = useState<Record<DailyKind, MyScores | null>>({
    com: null,
    capitals: null,
  })
  const [errors, setErrors] = useState<Record<DailyKind, string | null>>({
    com: null,
    capitals: null,
  })
  const [loading, setLoading] = useState(true)
  const year = new Date().getFullYear()
  const today = localDate()
  const mine = scores[game]
  const error = errors[game]

  useEffect(() => {
    if (!ready) return
    if (!user) {
      setScores({ com: null, capitals: null })
      setErrors({ com: null, capitals: null })
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
    ;(async () => {
      try {
        const token = await accessToken()
        if (!token) throw new Error('Not signed in.')
        const [com, cap] = await Promise.allSettled([
          api.getMyScores(token, 'com'),
          api.getMyScores(token, 'capitals'),
        ])
        if (cancelled) return
        setScores({
          com: com.status === 'fulfilled' ? com.value : null,
          capitals: cap.status === 'fulfilled' ? cap.value : null,
        })
        setErrors({
          com: com.status === 'rejected' ? loadError(com.reason) : null,
          capitals: cap.status === 'rejected' ? loadError(cap.reason) : null,
        })
      } catch (err) {
        if (!cancelled) {
          const message = loadError(err)
          setScores({ com: null, capitals: null })
          setErrors({ com: message, capitals: message })
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ready, user])

  const byDate = useMemo(() => scoreByDate(mine?.scores ?? []), [mine])
  const todayScore = mine?.scores.find((s) => s.date === today)?.total ?? null
  const avg =
    mine && mine.scores.length > 0
      ? Math.round(mine.scores.reduce((sum, s) => sum + s.total, 0) / mine.scores.length)
      : null
  const best = mine?.personalBest ?? null

  async function onSignOut() {
    await signOut()
    navigate(capitals ? { page: 'capitals' } : { page: 'daily' })
  }

  if (!ready) {
    return (
      <div className="account rise">
        <h1 className="account-title">Account</h1>
        <p className="account-muted">Loading…</p>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="account account-gate rise">
        <h1 className="account-title">Account</h1>
        <p className="account-lead">
          Sign in to keep today’s score, average, best, and play calendar across devices.
        </p>
        <AuthForms titleId="account-auth-title" embedded />
      </div>
    )
  }

  return (
    <div className="account rise">
      <header className="account-header">
        <h1 className="account-title">Account</h1>
        <p className="account-email">{user.email}</p>
      </header>

      <div className="account-games" role="tablist" aria-label="Daily calendars">
        {GAMES.map((item) => {
          const selected = item.id === game
          return (
            <a
              key={item.id}
              role="tab"
              id={`account-game-${item.id}`}
              className={`account-game${selected ? ' is-selected' : ''}`}
              href={routeHref({ page: 'account', game: item.id })}
              aria-selected={selected}
              aria-controls="account-game-panel"
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                const next = item.id === 'com' ? 'capitals' : 'com'
                navigate({ page: 'account', game: next })
                window.setTimeout(() => {
                  document.getElementById(`account-game-${next}`)?.focus()
                }, 0)
              }}
            >
              {item.label}
            </a>
          )
        })}
      </div>

      <div id="account-game-panel" role="tabpanel" aria-labelledby={`account-game-${game}`}>
        {loading && <p className="account-muted">Loading scores…</p>}
        {!loading && error && (
          <p className="account-error" role="status">
            {error}
          </p>
        )}

        {!loading && !error && mine && (
          <>
            <dl className="account-stats">
              <div>
                <dd className="is-today">{todayScore ?? '—'}</dd>
                <dt>Today</dt>
              </div>
              <div>
                <dd className="is-avg">{avg ?? '—'}</dd>
                <dt>Avg</dt>
              </div>
              <div>
                <dd className="is-best">{best ?? '—'}</dd>
                <dt>Best</dt>
              </div>
            </dl>

            <section className="account-section" aria-labelledby="account-calendar-heading">
              <div className="account-section-head">
                <h2 id="account-calendar-heading" className="account-section-title">
                  {year}
                </h2>
                <p className="account-muted">
                  {capitals ? 'Capitals Daily finishes this year' : 'Daily finishes this year'}
                </p>
              </div>
              <PlayCalendar year={year} byDate={byDate} />
            </section>
          </>
        )}
      </div>

      <div className="account-actions">
        <a
          className="btn btn-primary"
          href={routeHref(capitals ? { page: 'capitals' } : { page: 'daily' })}
        >
          {capitals ? 'Play today’s Capitals Daily' : 'Play today’s Daily'}
        </a>
        <button type="button" className="btn" onClick={() => void onSignOut()}>
          Sign out
        </button>
      </div>
    </div>
  )
}

function PlayCalendar({
  year,
  byDate,
}: {
  year: number
  byDate: Map<string, MyDailyScore>
}) {
  const today = localDate()
  const months = Array.from({ length: 12 }, (_, month) => month)

  return (
    <div className="play-calendar">
      {months.map((month) => (
        <MonthGrid key={month} year={year} month={month} byDate={byDate} today={today} />
      ))}
    </div>
  )
}

function MonthGrid({
  year,
  month,
  byDate,
  today,
}: {
  year: number
  month: number
  byDate: Map<string, MyDailyScore>
  today: string
}) {
  const label = new Date(year, month, 1).toLocaleDateString('en-US', { month: 'short' })
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  // Sunday-start grid to match common calendars.
  const startWeekday = new Date(year, month, 1).getDay()
  const cells: Array<{ day: number | null; iso?: string }> = []
  for (let i = 0; i < startWeekday; i++) cells.push({ day: null })
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    cells.push({ day, iso })
  }

  return (
    <div className="play-month">
      <p className="play-month-label">{label}</p>
      <div className="play-month-grid" role="grid" aria-label={`${label} ${year}`}>
        {cells.map((cell, i) => {
          if (cell.day == null || !cell.iso) {
            return <span key={`e-${i}`} className="play-day is-empty" aria-hidden="true" />
          }
          const score = byDate.get(cell.iso)
          const future = cell.iso > today
          const title = score
            ? `${formatDay(cell.iso)} · ${score.total}/${score.rounds * MAX_ROUND_SCORE}`
            : formatDay(cell.iso)
          return (
            <span
              key={cell.iso}
              className={[
                'play-day',
                score ? 'is-played' : '',
                cell.iso === today ? 'is-today' : '',
                future ? 'is-future' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              title={title}
              aria-label={title}
              style={
                score
                  ? {
                      background: scoreFillBlue(score.total / (score.rounds * MAX_ROUND_SCORE)),
                    }
                  : undefined
              }
            />
          )
        })}
      </div>
    </div>
  )
}

/** Black → brand blue by score fraction (same idea as daily round chips). */
function scoreFillBlue(t: number): string {
  const x = Math.min(1, Math.max(0, t))
  return `rgb(${Math.round(0x1d * x)} ${Math.round(0x5f * x)} ${Math.round(0xd1 * x)})`
}
