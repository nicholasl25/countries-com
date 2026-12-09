import { useEffect, useState } from 'react'
import { trackEvent } from '../analytics'
import { api, ApiError, type DailyGame as Daily, type DailyRound } from '../api'
import { GuessRound, type PlayedRound } from '../components/GuessRound'
import {
  MAX_ROUND_SCORE,
  copyText,
  formatDay,
  formatPercent,
  loadProgress,
  localDate,
  saveProgress,
  scoreEmoji,
  scoreFill,
  shareText,
  totalScore,
} from '../daily'
import { metricDef } from '../metrics'
import { absoluteHref, routeHref } from '../router'

export function DailyGame() {
  const [date] = useState(localDate)
  const [game, setGame] = useState<Daily | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [played, setPlayed] = useState<PlayedRound[]>(() => loadProgress(date))
  const [index, setIndex] = useState(played.length)
  const [copied, setCopied] = useState<boolean | null>(null)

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

  const rounds = game?.rounds ?? []
  const current = Math.max(0, Math.min(index, rounds.length - 1))
  const round: DailyRound | null = rounds[current] ?? null
  const finished = game !== null && played.length >= rounds.length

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
      {game && finished && <DailySummary game={game} played={played} text={text} copied={copied} />}
    </GuessRound>
  )
}

type SummaryProps = {
  game: Daily
  played: PlayedRound[]
  /** The share text, shown for manual copying if copying failed */
  text: string
  copied: boolean | null
}

function roundPlaceName(round: DailyRound): string {
  const name = round.territory.name
  if (round.year != null) return `${name} (${round.year})`
  if (round.metric && round.metric !== 'population') return `${name} (${metricDef(round.metric).label})`
  return name
}

function DailySummary({ game, played, text, copied }: SummaryProps) {
  const total = totalScore(played.map((r) => r.result.score))
  const possible = game.rounds.length * MAX_ROUND_SCORE

  return (
    <div className="daily-summary">
      <p className="score">
        <span className="score-value">
          {total}/{possible}
        </span>
      </p>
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
      {copied === false && (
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
      <p className="daily-next">New rounds tomorrow.</p>
    </div>
  )
}
