import { useState, type ReactNode } from 'react'
import type { MetricId } from '../api'
import { trackEvent } from '../analytics'
import { api, type GuessResult, type LatLon, type Territory } from '../api'
import { formatPercent } from '../daily'
import { formatKm, formatLatLon } from '../geo'
import { PAST_HEAT_STOPS } from '../heatmap'
import { metricDef } from '../metrics'
import { PlaceHeading } from './PlaceHeading'
import { HeatLegend, TerritoryMap } from './TerritoryMap'

export type PlayedRound = { guess: LatLon; result: GuessResult }

type Props = {
  /** null while the territory is loading */
  territory: Territory | null
  /** Time-travel year for historical rounds; null is the present */
  year?: number | null
  /** Present-day CoM weight; forced to population when year is set */
  metric?: MetricId
  /** Shown instead of the map if the territory failed to load */
  loadError?: string | null
  onRetry?: () => void
  /** Shown under the instruction, e.g. the game mode or round */
  header?: ReactNode
  /** Daily round type label, e.g. "Easy" or "Misc · 1900" */
  typeLabel?: string | null
  /** The finished guess, if this round has been played */
  played: PlayedRound | null
  onPlayed: (round: PlayedRound) => void
  /** Shown in the map's bottom-right corner once the round is played, e.g. a next button */
  action?: ReactNode
  /** Shown under the score once the round is played */
  children?: ReactNode
}

/** One territory: click a guess, submit it, then show the score and heat map. */
export function GuessRound({
  territory,
  year = null,
  metric = 'population',
  loadError,
  onRetry,
  header,
  typeLabel = null,
  played,
  onPlayed,
  action,
  children,
}: Props) {
  const [pending, setPending] = useState<LatLon | null>(null)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const activeMetric = year ? 'population' : metric
  const def = metricDef(activeMetric)
  const MetricIcon = def.icon
  const loading = !territory && !loadError
  const ready = territory && !played && !pending

  function onPick(point: LatLon) {
    if (!ready) return
    setSubmitError(null)
    setPending(point)
    api
      .submitGuess(territory.id, point, year, activeMetric)
      .then((result) => {
        trackEvent(year ? 'guess-past' : 'guess', year ? `Guess · ${year}` : `Guess · ${activeMetric}`)
        onPlayed({ guess: point, result })
      })
      .catch((err: unknown) => {
        setSubmitError(err instanceof Error ? err.message : 'Could not submit your guess.')
      })
      .finally(() => setPending(null))
  }

  const result = played?.result
  const heatStops = year ? PAST_HEAT_STOPS : def.heatStops
  const placeName =
    territory &&
    (year
      ? `${territory.name} (${year})`
      : activeMetric !== 'population'
        ? `${territory.name} (${def.label})`
        : territory.name)
  const themeClass = year ? 'is-past' : def.themeClass

  return (
    <>
      <p className="instruction rise delay">
        {result ? (
          <>Your guess versus the true {def.noun} center</>
        ) : (
          <>
            Click the map where you think the {def.noun}{' '}
            <span className="nowrap">center of mass</span> sits.
          </>
        )}
      </p>

      {header}

      {territory && placeName ? (
        <PlaceHeading className="rise delay" name={placeName} region={territory.region} />
      ) : (
        <p className="place rise delay" aria-hidden="true" />
      )}

      {/* Theme class here so historical / metric rounds tint before the heat map. */}
      <div className={`board-wrap rise delay-2${themeClass ? ` ${themeClass}` : ''}`}>
        <div className={`board${loading ? ' is-loading' : ''}`}>
          {loading && (
            <div className="state" role="status">
              <div className="skeleton-map" />
              <p>Loading territory…</p>
            </div>
          )}

          {loadError && (
            <div className="state" role="alert">
              <p className="state-title">Couldn’t load the map</p>
              <p className="state-body">{loadError}</p>
              {onRetry && (
                <button type="button" className="btn" onClick={onRetry}>
                  Try again
                </button>
              )}
            </div>
          )}

          {territory && placeName && (
            <TerritoryMap
              key={`${territory.id}-${year ?? 'present'}-${activeMetric}`}
              shape={territory.shape}
              placeName={placeName}
              label={`Map of ${placeName}. Click or use arrow keys and Enter to place your guess.`}
              guess={played?.guess ?? pending}
              trueCom={result?.trueCom ?? null}
              comColor={def.comColor}
              comLabel={`${def.label} center of mass`}
              comMetric={activeMetric}
              sigmaKm={result?.sigmaKm ?? null}
              density={result?.density ?? null}
              heatStops={heatStops}
              onPick={ready ? onPick : undefined}
            />
          )}

          {/* Same corner as the post-guess summary; swaps out once results land. */}
          {typeLabel && !played && (
            <p className="round-type">{typeLabel}</p>
          )}

          {played && (
            <dl className="board-summary">
              <div>
                <dt>
                  <svg className="summary-icon" viewBox="-8 -8 16 16" aria-hidden="true">
                    <path className="guess-x" d="M -5 -5 L 5 5 M 5 -5 L -5 5" />
                  </svg>
                  Guess:
                </dt>
                <dd>{formatLatLon(played.guess, true)}</dd>
              </div>
              <div>
                <dt>
                  {activeMetric === 'population' ? (
                    <svg className="summary-icon" viewBox="-8 -8 16 16" aria-hidden="true">
                      <circle r="4.5" className="pin-core com" style={{ fill: def.comColor }} />
                    </svg>
                  ) : (
                    <span className="summary-metric-icon" style={{ color: def.comColor }} aria-hidden="true">
                      <MetricIcon />
                    </span>
                  )}
                  True CoM:
                </dt>
                <dd>{formatLatLon(played.result.trueCom, true)}</dd>
              </div>
              {played.result.sigmaKm && (
                <div className="summary-wide-only">
                  <dt>
                    <svg className="summary-icon" viewBox="-8 -8 16 16" aria-hidden="true">
                      <circle r="6" className="summary-ring" />
                    </svg>
                    Ring spacing:
                  </dt>
                  <dd>{formatKm(played.result.sigmaKm)}</dd>
                </div>
              )}
              <div className="summary-wide-only">
                <dt>Score:</dt>
                <dd>{formatPercent(played.result.score)}</dd>
              </div>
            </dl>
          )}

          {result && action && <div className="board-action">{action}</div>}
        </div>
      </div>

      <div className="meta rise delay-2" aria-live="polite">
        {submitError && ready && (
          <p className="hint" role="alert">
            {submitError}
          </p>
        )}

        {result && (
          <div className="result">
            <p className="score">
              <span className="score-value">{formatPercent(result.score)}</span>
            </p>
            <p className="distance">
              {result.distanceKm < 1 ? 'Less than 1 km' : `${result.distanceKm.toFixed(0)} km`} from
              the true <span className="nowrap">center of mass (CoM)</span>
            </p>
            <HeatLegend stops={heatStops} low={def.heatLow} high={def.heatHigh} />
            {children}
          </div>
        )}
      </div>
    </>
  )
}
