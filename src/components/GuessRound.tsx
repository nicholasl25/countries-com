import { useState, type ReactNode } from 'react'
import type { MetricId } from '../api'
import { trackEvent } from '../analytics'
import { api, type GuessResult, type LatLon, type Territory } from '../api'
import { formatPercent } from '../daily'
import { formatKm, formatLatLon } from '../geo'
import { PAST_HEAT_STOPS } from '../heatmap'
import { metricDef } from '../metrics'
import { CapitalReveal } from './CapitalReveal'
import { EmblemLoader } from './EmblemLoader'
import { PlaceHeading } from './PlaceHeading'
import { HeatLegend, TerritoryMap, type OverlayCom } from './TerritoryMap'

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
  const [capitalRevealClosed, setCapitalRevealClosed] = useState(false)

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
  const isCapital = activeMetric === 'capital'
  const heatStops = year ? PAST_HEAT_STOPS : def.heatStops
  const placeName =
    territory &&
    (year
      ? `${territory.name} (${year})`
      : activeMetric !== 'population'
        ? `${territory.name} (${def.label})`
        : territory.name)
  const themeClass = year ? 'is-past' : def.themeClass
  const capitalPlace = territory ? `${territory.name}, ${territory.region}` : undefined
  const primaryCapital =
    isCapital && result?.capitals
      ? (result.capitals.find((c) => c.name === result.capitalName) ?? result.capitals[0])
      : null
  const extraCapitals: OverlayCom[] =
    isCapital && result?.capitals
      ? result.capitals
          .filter((c) => c.lat !== result.trueCom.lat || c.lon !== result.trueCom.lon)
          .map((c) => ({
            id: c.name,
            point: { lat: c.lat, lon: c.lon },
            color: def.comColor,
            label: c.name,
            metric: 'capital' as const,
            population: c.population,
            location: capitalPlace,
          }))
      : []

  const capitalRevealOpen = Boolean(played && isCapital && !capitalRevealClosed)

  return (
    <>
      <p className="instruction rise delay">
        {result ? (
          isCapital ? (
            <>Your guess versus the capital</>
          ) : (
            <>Your guess versus the true {def.noun} center</>
          )
        ) : isCapital ? (
          <>Click the map where you think the capital city sits.</>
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
              <EmblemLoader />
              <p className="state-loading-label">Loading territory…</p>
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
              comLabel={
                isCapital
                  ? (result?.capitalName ?? 'Capital')
                  : `${def.label} center of mass`
              }
              comMetric={activeMetric}
              sigmaKm={isCapital ? null : (result?.sigmaKm ?? null)}
              density={result?.density ?? null}
              heatStops={heatStops}
              overlayComs={extraCapitals}
              capitalPopulation={primaryCapital?.population}
              capitalLocation={capitalPlace}
              capitalPinPopup={!isCapital}
              onCapitalPin={isCapital && played ? () => setCapitalRevealClosed(false) : undefined}
              onPick={ready ? onPick : undefined}
            />
          )}

          {isCapital && played && capitalRevealOpen && territory && (
            <CapitalReveal
              key={played.result.capitalName ?? territory.id}
              capitalName={played.result.capitalName ?? primaryCapital?.name ?? 'Capital'}
              territoryId={territory.id}
              territoryName={territory.name}
              population={primaryCapital?.population}
              score={played.result.score}
              distanceKm={played.result.distanceKm}
              otherCapitals={extraCapitals.map((c) => c.label)}
              onClose={() => setCapitalRevealClosed(true)}
            />
          )}

          {/* Same corner as the post-guess summary; swaps out once results land. */}
          {typeLabel && !played && (
            <p className="round-type">{typeLabel}</p>
          )}

          {played && !(isCapital && capitalRevealOpen) && (
            <dl className="board-summary">
              {!isCapital && (
                <div>
                  <dt>
                    <svg className="summary-icon" viewBox="-8 -8 16 16" aria-hidden="true">
                      <path className="guess-x" d="M -5 -5 L 5 5 M 5 -5 L -5 5" />
                    </svg>
                    Guess:
                  </dt>
                  <dd>{formatLatLon(played.guess, true)}</dd>
                </div>
              )}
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
                  {isCapital ? 'Capital:' : 'True CoM:'}
                </dt>
                <dd>
                  {isCapital
                    ? (played.result.capitalName ?? 'Capital')
                    : formatLatLon(played.result.trueCom, true)}
                </dd>
              </div>
              {!isCapital && played.result.sigmaKm && (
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
              {result.distanceKm < 1 ? 'Less than 1 km' : `${result.distanceKm.toFixed(0)} km`} from{' '}
              {isCapital ? (
                <span className="nowrap">{result.capitalName ?? 'the capital'}</span>
              ) : (
                <>
                  the true <span className="nowrap">center of mass (CoM)</span>
                </>
              )}
            </p>
            <HeatLegend stops={heatStops} low={def.heatLow} high={def.heatHigh} />
            {children}
          </div>
        )}
      </div>
    </>
  )
}
