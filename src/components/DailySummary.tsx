import type { DailyGame as Daily, DailyRound, DailyStats, MyScores } from '../api'
import {
  MAX_ROUND_SCORE,
  formatDay,
  formatPercent,
  scoreEmoji,
  totalScore,
} from '../daily'
import { metricDef } from '../metrics'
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
  const showChart = stats != null && stats.plays >= CHART_MIN_PLAYS
  const maxBucket = showChart ? Math.max(...stats.buckets, 1) : 1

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
          <p className="daily-chart-title">Today’s scores</p>
          <ul className="daily-chart-bars">
            {stats.buckets.map((count, i) => {
              const lo = i * 100
              const hi = i === stats.buckets.length - 1 ? possible : lo + 99
              const label = `${lo}–${hi}`
              const height = Math.max(4, Math.round((count / maxBucket) * 72))
              return (
                <li key={label}>
                  <div className="daily-chart-bar" style={{ height }} title={`${label}: ${count}`} />
                  <span className="daily-chart-label">{label}</span>
                  <span className="daily-chart-count">{count}</span>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {signedIn && mine && (
        <div className="daily-history">
          <p className="daily-history-title">
            Your scores
            {mine.personalBest != null && (
              <span className="daily-history-best"> · best {mine.personalBest}</span>
            )}
          </p>
          {mine.scores.length === 0 ? (
            <p className="hint">Finish a daily while signed in to start a history.</p>
          ) : (
            <ol className="daily-history-list">
              {mine.scores.slice(0, 14).map((s) => (
                <li key={s.date}>
                  <span>{formatDay(s.date)}</span>
                  <span className="daily-history-total">
                    {s.total}/{s.rounds * MAX_ROUND_SCORE}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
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
