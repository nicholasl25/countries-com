import { useEffect, useState } from 'react'
import { trackEvent } from '../analytics'
import { api, ApiError, type DailyGame as Daily, type DailyRound, type DailyStats, type MyScores } from '../api'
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
  shareText,
  totalScore,
} from '../daily'
import { absoluteHref, routeHref } from '../router'

export function DailyGame() {
  const [date] = useState(localDate)
  const [game, setGame] = useState<Daily | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [played, setPlayed] = useState<PlayedRound[]>(() => loadProgress(date))
  const [index, setIndex] = useState(played.length)
  const [copied, setCopied] = useState<boolean | null>(null)
  const [rank, setRank] = useState<{ betterThan: number; plays: number } | null>(null)
  const [stats, setStats] = useState<DailyStats | null>(null)
  const [mine, setMine] = useState<MyScores | null>(null)
  const { user } = useAuth()

  function load() {
    setError(null)
    api.getDaily(date).then(setGame, (err: unknown) => {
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
          },
          token,
        )
        if (cancelled) return
        if (result.betterThan != null) {
          setRank({ betterThan: result.betterThan, plays: result.plays })
        }
        if (token) {
          try {
            const nextMine = await api.getMyScores(token)
            if (!cancelled) setMine(nextMine)
          } catch {
            // ignore
          }
        }
      } catch {
        // Score store optional: game still works without ranking.
      }

      try {
        const next = await api.getDailyStats(game.date)
        if (!cancelled) setStats(next)
      } catch {
        // ignore
      }
    })()

    return () => {
      cancelled = true
    }
  }, [finished, game, played])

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
        const next = await api.getMyScores(token)
        if (!cancelled) setMine(next)
      } catch {
        if (!cancelled) setMine(null)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [user, finished])

  if (missing) {
    return (
      <div className="state rise">
        <p className="state-title">No daily game today</p>
        <p className="state-body">Today’s rounds haven’t been picked yet. Check back tomorrow.</p>
        <a className="btn" href={routeHref({ page: 'random', category: null, year: null, metric: 'population' })}>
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
    saveProgress(date, next)
    if (played.length === 0) trackEvent('daily-start', `Daily started · ${date}`)
    if (game && next.length >= game.rounds.length) {
      trackEvent('daily-complete', `Daily finished · ${date}`)
    }
  }

  const text = game && finished ? shareText(game, played, absoluteHref({ page: 'daily' })) : ''

  async function copy() {
    const ok = await copyText(text)
    setCopied(ok)
    if (ok) window.setTimeout(() => setCopied(null), 2000)
  }

  return (
    <GuessRound
      key={`${date}-${current}-${round?.territory.id ?? ''}-${round?.year ?? ''}-${round?.metric ?? 'population'}`}
      territory={round?.territory ?? null}
      year={round?.year ?? null}
      metric={round?.metric ?? 'population'}
      loadError={error}
      onRetry={load}
      header={
        game && (
          <div className="daily-bar">
            <p className="daily-title">
              Daily #{game.number} · {formatDay(game.date)}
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
          <button type="button" className="btn btn-primary" onClick={copy}>
            {copied ? 'Copied!' : 'Copy score'}
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => setIndex(current + 1)}>
            Next round ›
          </button>
        )
      }
    >
      {game && finished && (
        <DailySummary
          game={game}
          played={played}
          text={text}
          copied={copied}
          rank={rank}
          stats={stats}
          mine={mine}
          signedIn={Boolean(user)}
        />
      )}
    </GuessRound>
  )
}
