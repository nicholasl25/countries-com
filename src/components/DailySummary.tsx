import type { CSSProperties } from 'react'
import type { DailyGame as Daily, DailyRound, DailyStats, MyScores } from '../api'
import {
  MAX_ROUND_SCORE,
  formatPercent,
  scoreEmoji,
  totalScore,
} from '../daily'
import { metricDef } from '../metrics'
import { routeHref } from '../router'
import type { PlayedRound } from './GuessRound'

/** Show the distribution chart once enough people have finished today. */
export const CHART_MIN_PLAYS = 20

type Props = {
  game: Daily
  played: PlayedRound[]
  /** The share text, shown for manual copying if copying failed */
  text: string
  copied: boolean | null
  rank: { betterThan: number; plays: number } | null
  stats: DailyStats | null
  mine: MyScores | null
  signedIn: boolean
}

function roundPlaceName(round: DailyRound): string {
  const name = round.territory.name
  if (round.year != null) return `${name} (${round.year})`
  if (round.metric && round.metric !== 'population') return `${name} (${metricDef(round.metric).label})`
  return name
}

function topPercentLabel(betterThan: number): string {
  const top = Math.max(1, Math.min(100, 100 - betterThan))
  return `Top ${top}% today`
}

/** Post-game breakdown: total, percentile, optional chart, signed-in history. */
export function DailySummary({ game, played, text, copied, rank, stats, mine, signedIn }: Props) {
  const total = totalScore(played.map((r) => r.result.score))
  const possible = game.rounds.length * MAX_ROUND_SCORE
  const showChart = stats != null && stats.plays >= CHART_MIN_PLAYS && stats.buckets.length > 0
  const maxBucket = showChart ? Math.max(...stats.buckets, 1) : 1
  const bucketWidth = showChart ? Math.round(possible / stats.buckets.length) || 50 : 50
  const myBucket = showChart
    ? Math.min(Math.max(Math.floor(total / bucketWidth), 0), stats.buckets.length - 1)
    : -1
  const axisTicks = Array.from({ length: 6 }, (_, i) => Math.round((possible * i) / 5))

  return (
    <div className="daily-summary">
      <p className="score">
        <span className="score-value">
          {total}/{possible}
        </span>
      </p>
      {rank && (
        <p className="daily-rank">
          {topPercentLabel(rank.betterThan)}
          <span className="daily-rank-meta"> · {rank.plays} play{rank.plays === 1 ? '' : 's'}</span>
        </p>
      )}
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
      {showChart && (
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
              <a className="daily-history-link" href={routeHref({ page: 'account' })}>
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
