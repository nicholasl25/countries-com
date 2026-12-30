import { ChevronRight, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { DailyGame as Daily, DailyKind, DailyRound, DailyStats, MyScores } from '../api'
import { authEnabled } from '../auth'
import {
  MAX_ROUND_SCORE,
  formatDay,
  formatPercent,
  scoreEmoji,
  totalScore,
} from '../daily'
import { metricDef } from '../metrics'
import { routeHref } from '../router'
import { AuthForms } from './AuthMenu'
import type { PlayedRound } from './GuessRound'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

type Props = {
  game: Daily
  played: PlayedRound[]
  text: string
  copied: boolean | null
  shared: 'shared' | 'copied' | false | null
  rank: { betterThan: number; plays: number } | null
  stats: DailyStats | null
  mine: MyScores | null
  signedIn: boolean
  kind?: DailyKind
  onCopy: () => void
  onShare: () => void
  onClose: () => void
}

function roundPlaceName(round: DailyRound): string {
  const name = round.territory.name
  if (round.year != null) return `${name} (${round.year})`
  if (round.metric && round.metric !== 'population' && round.metric !== 'capital') {
    return `${name} (${metricDef(round.metric).label})`
  }
  return name
}

function topPercentLabel(betterThan: number): string {
  const top = Math.max(1, Math.min(100, 100 - betterThan))
  return `Top ${top}% today`
}

function mastOffset(): number {
  return document.querySelector('.mast')?.getBoundingClientRect().bottom ?? 0
}

/** Finish popup: histogram, round scores, copy/share, and the other daily. */
export function DailySummary({
  game,
  played,
  text,
  copied,
  shared,
  rank,
  stats,
  mine,
  signedIn,
  kind = 'com',
  onCopy,
  onShare,
  onClose,
}: Props) {
  const titleId = useId()
  const authTitleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const [authOpen, setAuthOpen] = useState(false)
  const [mastH, setMastH] = useState(mastOffset)
  const total = totalScore(played.map((r) => r.result.score))
  const possible = game.rounds.length * MAX_ROUND_SCORE
  const showChart = stats != null && stats.plays > 0 && stats.buckets.length > 0
  const maxBucket = showChart ? Math.max(...stats.buckets, 1) : 1
  const bucketWidth = showChart ? Math.round(possible / stats.buckets.length) || 50 : 50
  const myBucket = showChart
    ? Math.min(Math.max(Math.floor(total / bucketWidth), 0), stats.buckets.length - 1)
    : -1
  const axisTicks = Array.from({ length: 6 }, (_, i) => Math.round((possible * i) / 5))
  const capitals = kind === 'capitals'

  useLayoutEffect(() => {
    const sync = () => setMastH(mastOffset())
    sync()
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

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
        if (authOpen) setAuthOpen(false)
        else onClose()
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
  }, [onClose, authOpen])

  useEffect(() => {
    if (signedIn) setAuthOpen(false)
  }, [signedIn])

  const shareLabel =
    shared === 'shared' ? 'Shared!' : shared === 'copied' ? 'Copied!' : 'Share score'

  return createPortal(
    <div
      className="daily-modal"
      role="presentation"
      style={{ top: mastH }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panelRef}
        className={`daily-panel${authOpen ? ' is-auth' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={authOpen ? authTitleId : titleId}
      >
        <button type="button" className="auth-close" aria-label="Close" onClick={onClose}>
          <X aria-hidden="true" strokeWidth={2} />
        </button>

        {authOpen ? (
          <>
            <button type="button" className="daily-auth-back" onClick={() => setAuthOpen(false)}>
              Back to results
            </button>
            <AuthForms titleId={authTitleId} />
          </>
        ) : (
          <>
            <h2 className="daily-panel-title" id={titleId}>
              {capitals ? 'Capitals Daily' : 'Daily'} #{game.number}
              <span className="daily-panel-date"> · {formatDay(game.date)}</span>
            </h2>

            <p className="score">
              <span className="score-value">
                {total}/{possible}
              </span>
            </p>
            {rank && (
              <p className="daily-rank">
                {topPercentLabel(rank.betterThan)}
                <span className="daily-rank-meta">
                  {' '}
                  · {rank.plays} play{rank.plays === 1 ? '' : 's'}
                </span>
              </p>
            )}

            <div className="daily-share-block">
              {game.date === '2026-12-24' && (
                <p className="daily-share-plea">
                  Help Countries-CoM remain ad free by sharing with friends.
                </p>
              )}
              <div className="daily-share-actions">
                <button type="button" className="btn btn-primary" onClick={onCopy}>
                  {copied ? 'Copied!' : 'Copy score'}
                </button>
                <button type="button" className="btn btn-share" onClick={onShare}>
                  {shareLabel}
                </button>
              </div>
            </div>
            {(copied === false || shared === false) && (
              <>
                <p className="hint" role="alert">
                  Couldn’t copy automatically. Copy it from here:
                </p>
                <textarea
                  className="daily-share"
                  readOnly
                  rows={played.length + 3}
                  value={text}
                  ref={(el) => el?.select()}
                  onFocus={(e) => e.currentTarget.select()}
                />
              </>
            )}

            {showChart ? (
              <div className="daily-chart" aria-label={`Score distribution for ${stats.plays} plays`}>
                <ul
                  className="daily-chart-bars"
                  style={{ '--buckets': stats.buckets.length } as CSSProperties}
                >
                  {stats.buckets.map((count, i) => {
                    const lo = i * bucketWidth
                    const hi = i === stats.buckets.length - 1 ? possible : lo + bucketWidth - 1
                    const label = `${lo}–${hi}`
                    const isMine = i === myBucket
                    const height = count === 0 ? 0 : Math.max(4, Math.round((count / maxBucket) * 72))
                    const tooltip = `${label}: ${count} ${count === 1 ? 'play' : 'plays'}${isMine ? ' (you)' : ''}`
                    return (
                      <li key={label} aria-current={isMine ? 'true' : undefined}>
                        <span className={`daily-chart-count${isMine ? ' is-mine' : ''}`}>
                          {count > 0 ? count : ''}
                        </span>
                        <div
                          className={`daily-chart-bar${count === 0 ? ' is-empty' : ''}${isMine ? ' is-mine' : ''}`}
                          style={{ height }}
                          title={tooltip}
                        />
                      </li>
                    )
                  })}
                </ul>
                <div className="daily-chart-axis" aria-hidden="true">
                  {axisTicks.map((tick) => (
                    <span key={tick}>{tick}</span>
                  ))}
                </div>
              </div>
            ) : null}

            <ol className="daily-breakdown">
              {played.map((r, i) => (
                <li key={`${i}-${game.rounds[i].territory.id}-${game.rounds[i].year ?? 'now'}-${game.rounds[i].metric}`}>
                  <span aria-hidden="true">{scoreEmoji(r.result.score)}</span>
                  <span className="daily-breakdown-name">
                    <span className="daily-breakdown-type">Round #{i + 1}</span>
                    {roundPlaceName(game.rounds[i])}
                  </span>
                  <span className="daily-breakdown-score">{formatPercent(r.result.score)}</span>
                </li>
              ))}
            </ol>

            {!signedIn && authEnabled && (
              <div className="daily-auth">
                <p className="daily-auth-desc">Sign in or create an account to keep track of scores.</p>
                <button type="button" className="btn" onClick={() => setAuthOpen(true)}>
                  Sign in / Create account
                </button>
              </div>
            )}

            {signedIn && mine && (() => {
              const totals = mine.scores.some((s) => s.date === game.date)
                ? mine.scores.map((s) => s.total)
                : [...mine.scores.map((s) => s.total), total]
              const avg = Math.round(totals.reduce((sum, n) => sum + n, 0) / totals.length)
              const best = Math.max(mine.personalBest ?? 0, ...totals)
              return (
                <div className="daily-history">
                  <div className="daily-history-header">
                    <p className="daily-history-title">Your scores</p>
                    <a
                      className="daily-history-link"
                      href={routeHref({ page: 'account', game: kind })}
                    >
                      Calendar →
                    </a>
                  </div>
                  <dl className="daily-history-stats">
                    <div>
                      <dd className="is-today">{total}</dd>
                      <dt>Today</dt>
                    </div>
                    <div>
                      <dd className="is-avg">{avg}</dd>
                      <dt>Avg</dt>
                    </div>
                    <div>
                      <dd className="is-best">{best}</dd>
                      <dt>Best</dt>
                    </div>
                  </dl>
                </div>
              )
            })()}

            <div className="daily-cross">
              {capitals ? (
                <>
                  <p className="daily-cross-desc">Guess the population center. Five new rounds.</p>
                  <a className="btn btn-cap daily-cross-btn" href={routeHref({ page: 'daily' })}>
                    Play Countries-CoM
                    <ChevronRight aria-hidden="true" strokeWidth={2.4} />
                  </a>
                </>
              ) : (
                <>
                  <p className="daily-cross-desc">Guess the capital city. Five new rounds.</p>
                  <a className="btn btn-cap daily-cross-btn" href={routeHref({ page: 'capitals' })}>
                    <span className="daily-cross-new">NEW</span>
                    Play Countries-Cap
                    <ChevronRight aria-hidden="true" strokeWidth={2.4} />
                  </a>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  )
}
