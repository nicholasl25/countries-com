import { useEffect, useMemo, useState } from 'react'
import { api, type MyDailyScore, type MyScores } from '../api'
import { AuthForms } from '../components/AuthMenu'
import { accessToken, signOut, useAuth } from '../auth'
import { formatDay, localDate, MAX_ROUND_SCORE } from '../daily'
import { navigate, routeHref } from '../router'

/** Consecutive days with a score, ending today or yesterday (Wordle-style). */
export function currentStreak(scores: MyDailyScore[], today = localDate()): number {
  const days = new Set(scores.map((s) => s.date))
  if (days.size === 0) return 0

  const start = days.has(today) ? today : shiftDate(today, -1)
  if (!days.has(start)) return 0

  let streak = 0
  let cursor = start
  while (days.has(cursor)) {
    streak += 1
    cursor = shiftDate(cursor, -1)
  }
  return streak
}

function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + deltaDays)
  return localDate(d)
}

function scoreByDate(scores: MyDailyScore[]): Map<string, MyDailyScore> {
  return new Map(scores.map((s) => [s.date, s]))
}

export function Account() {
  const { ready, user } = useAuth()
  const [mine, setMine] = useState<MyScores | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const year = new Date().getFullYear()

  useEffect(() => {
    if (!ready) return
    if (!user) {
      setMine(null)
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false
    setLoading(true)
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
  }, [ready, user])

  const byDate = useMemo(() => scoreByDate(mine?.scores ?? []), [mine])
  const streak = mine ? currentStreak(mine.scores) : 0
  const daysPlayed = mine?.scores.length ?? 0
  const best = mine?.personalBest ?? null
  const bestEntry = mine?.scores.find((s) => s.total === best) ?? null

  async function onSignOut() {
    await signOut()
    navigate({ page: 'daily' })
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
          Sign in to keep a daily streak, high score, and play history across devices.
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
              <dt>Streak</dt>
              <dd>
                {streak}
                <span className="account-stat-unit">{streak === 1 ? ' day' : ' days'}</span>
              </dd>
            </div>
            <div>
              <dt>High score</dt>
              <dd>
                {best == null ? '—' : best}
                {bestEntry && (
                  <span className="account-stat-unit">/{bestEntry.rounds * MAX_ROUND_SCORE}</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Days played</dt>
              <dd>{daysPlayed}</dd>
            </div>
          </dl>

          <section className="account-section" aria-labelledby="account-calendar-heading">
            <div className="account-section-head">
              <h2 id="account-calendar-heading" className="account-section-title">
                {year}
              </h2>
              <p className="account-muted">Daily finishes this year</p>
            </div>
            <PlayCalendar year={year} byDate={byDate} />
          </section>

          <section className="account-section" aria-labelledby="account-history-heading">
            <div className="account-section-head">
              <h2 id="account-history-heading" className="account-section-title">
                Recent dailies
              </h2>
            </div>
            {mine.scores.length === 0 ? (
              <p className="account-muted">
                Finish today’s Daily to start a history.{' '}
                <a href={routeHref({ page: 'daily' })}>Play Daily</a>
              </p>
            ) : (
              <ol className="account-history">
                {mine.scores.slice(0, 30).map((s) => (
                  <li key={s.date}>
                    <time dateTime={s.date}>{formatDay(s.date)}</time>
                    <span className="account-history-score">
                      {s.total}/{s.rounds * MAX_ROUND_SCORE}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      <div className="account-actions">
        <a className="btn btn-primary" href={routeHref({ page: 'daily' })}>
          Play today’s Daily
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
