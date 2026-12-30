import { ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { trackEvent } from '../analytics'
import {
  api,
  ApiError,
  type DailyGame as Daily,
  type DailyKind,
  type DailyRound,
  type DailyStats,
  type MyScores,
} from '../api'
import { accessToken, anonId, useAuth } from '../auth'
import { DailySummary } from '../components/DailySummary'
import { GuessRound, type PlayedRound } from '../components/GuessRound'
import {
  copyText,
  formatDay,
  formatPercent,
  loadProgress,
  localDate,
  saveProgress,
  scoreFill,
  shareScore,
  shareText,
  totalScore,
} from '../daily'
import { absoluteHref, routeHref } from '../router'

export function DailyGame({ kind = 'com' }: { kind?: DailyKind }) {
  const [date] = useState(localDate)
  const [game, setGame] = useState<Daily | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [played, setPlayed] = useState<PlayedRound[]>(() => loadProgress(date, kind))
  const [index, setIndex] = useState(played.length)
  const [copied, setCopied] = useState<boolean | null>(null)
  const [shared, setShared] = useState<'shared' | 'copied' | false | null>(null)
  const [rank, setRank] = useState<{ betterThan: number; plays: number } | null>(null)
  const [stats, setStats] = useState<DailyStats | null>(null)
  const [mine, setMine] = useState<MyScores | null>(null)
  const [resultsOpen, setResultsOpen] = useState(false)
  const openedFinish = useRef(false)
  const justFinished = useRef(false)
  const finishTimer = useRef<number | null>(null)
  const { user } = useAuth()

  function clearFinishTimer() {
    if (finishTimer.current == null) return
    window.clearTimeout(finishTimer.current)
    finishTimer.current = null
  }

  function openResults() {
    clearFinishTimer()
    openedFinish.current = true
    setResultsOpen(true)
  }

  function load() {
    setError(null)
    api.getDaily(date, kind).then(setGame, (err: unknown) => {
      if (err instanceof ApiError && (err.status === 404 || err.status === 403)) setMissing(true)
      else setError(err instanceof Error ? err.message : 'Something went wrong.')
    })
  }

  // `date` is fixed for the life of the page.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [])

  const rounds = game?.rounds ?? []
  const finished = game !== null && played.length >= rounds.length

  useEffect(() => {
    if (!finished || !game) return
    let cancelled = false
    const total = totalScore(played.map((r) => r.result.score))

    ;(async () => {
      try {
        const token = await accessToken()
        const result = await api.submitDailyScore(
          {
            date: game.date,
            total,
            rounds: game.rounds.length,
            anonId: anonId(),
            game: kind,
          },
          token,
        )
        if (cancelled) return
        if (result.betterThan != null) {
          setRank({ betterThan: result.betterThan, plays: result.plays })
        }
        if (token) {
          try {
            const nextMine = await api.getMyScores(token, kind)
            if (!cancelled) setMine(nextMine)
          } catch {
            // ignore
          }
        }
      } catch {
        // Score store optional: game still works without ranking.
      }

      try {
        const next = await api.getDailyStats(game.date, kind)
        if (!cancelled) setStats(next)
      } catch {
        // ignore
      }
    })()

    return () => {
      cancelled = true
    }
  }, [finished, game, played, kind, user])

  useEffect(() => {
    if (!user) {
      setMine(null)
      return
    }
    let cancelled = false
    ;(async () => {
      try {
        const token = await accessToken()
        if (!token || cancelled) return
        const next = await api.getMyScores(token, kind)
        if (!cancelled) setMine(next)
      } catch {
        if (!cancelled) setMine(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [user, finished, kind])

  useEffect(() => {
    if (!finished || openedFinish.current) return
    const delay = justFinished.current ? 1000 : 0
    finishTimer.current = window.setTimeout(() => {
      finishTimer.current = null
      openResults()
    }, delay)
    return clearFinishTimer
  }, [finished])

  if (missing) {
    return (
      <div className="state rise">
        <p className="state-title">No daily game today</p>
        <p className="state-body">Today’s rounds haven’t been picked yet. Check back tomorrow.</p>
        <a
          className="btn"
          href={routeHref({
            page: 'random',
            game: kind === 'capitals' ? 'capitals' : 'com',
            category: null,
            year: null,
            metric: kind === 'capitals' ? 'capital' : 'population',
          })}
        >
          Play Random instead
        </a>
      </div>
    )
  }

  const current = Math.max(0, Math.min(index, rounds.length - 1))
  const round: DailyRound | null = rounds[current] ?? null

  function onPlayed(nextRound: PlayedRound) {
    const next = [...played, nextRound]
    setPlayed(next)
    saveProgress(date, next, kind)
    const label = kind === 'capitals' ? 'Capitals daily' : 'Daily'
    if (played.length === 0) trackEvent('daily-start', `${label} started · ${date}`)
    if (game && next.length >= game.rounds.length) {
      justFinished.current = true
      trackEvent('daily-complete', `${label} finished · ${date}`)
    }
  }

  const shareRoute = kind === 'capitals' ? ({ page: 'capitals' } as const) : ({ page: 'daily' } as const)
  const text = game && finished ? shareText(game, played, absoluteHref(shareRoute), kind) : ''

  async function copy() {
    const ok = await copyText(text)
    setCopied(ok)
    if (ok) window.setTimeout(() => setCopied(null), 2000)
  }

  async function share() {
    const title = kind === 'capitals' ? 'Countries-Cap Daily' : 'Countries-CoM Daily'
    const result = await shareScore(text, title)
    if (result === 'aborted') return
    setShared(result)
    if (result) window.setTimeout(() => setShared(null), 2000)
  }

  return (
    <>
      <GuessRound
        key={`${date}-${current}-${round?.territory.id ?? ''}-${round?.year ?? ''}-${round?.metric ?? 'population'}`}
        territory={round?.territory ?? null}
        year={round?.year ?? null}
        metric={round?.metric ?? (kind === 'capitals' ? 'capital' : 'population')}
        loadError={error}
        onRetry={load}
        header={
          game && (
            <div className="daily-bar">
              <p className="daily-title">
                {kind === 'capitals' ? 'Capitals Daily' : 'Daily'} #{game.number} · {formatDay(game.date)}
              </p>
              <ol className="daily-rounds" aria-label="Rounds">
                {rounds.map((r, i) => {
                  const score = played[i]?.result.score
                  const label =
                    score === undefined
                      ? `Round ${i + 1}: ${r.label}`
                      : `Round ${i + 1}: ${r.label}, ${formatPercent(score)}`
                  return (
                    <li key={`${i}-${r.territory.id}-${r.year ?? 'now'}-${r.metric}`}>
                      <button
                        type="button"
                        className={`daily-round${i === current ? ' is-current' : ''}${score !== undefined ? ' is-done' : ''}`}
                        style={score !== undefined ? { background: scoreFill(score) } : undefined}
                        aria-label={label}
                        aria-current={i === current ? 'step' : undefined}
                        disabled={!finished}
                        onClick={() => setIndex(i)}
                      >
                        {score === undefined ? i + 1 : formatPercent(score)}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </div>
          )
        }
        typeLabel={round?.label ?? null}
        played={played[current] ?? null}
        onPlayed={onPlayed}
        action={
          finished ? (
            <button type="button" className="btn btn-primary" onClick={openResults}>
              Results
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => setIndex(current + 1)}>
              Next round ›
            </button>
          )
        }
      />
      {finished && (
        <div className="daily-cross daily-cross-page">
          {kind === 'capitals' ? (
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
      )}
      {game && finished && resultsOpen && (
        <DailySummary
          game={game}
          played={played}
          text={text}
          copied={copied}
          shared={shared}
          rank={rank}
          stats={stats}
          mine={mine}
          signedIn={Boolean(user)}
          kind={kind}
          onCopy={copy}
          onShare={share}
          onClose={() => setResultsOpen(false)}
        />
      )}
    </>
  )
}
