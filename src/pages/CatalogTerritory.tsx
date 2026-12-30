import { useEffect, useMemo, useState } from 'react'
import { api, type CatalogDetail, type DailyKind, type DensityGrid, type MetricId } from '../api'
import { EmblemLoader } from '../components/EmblemLoader'
import { GameVersionLink } from '../components/GameVersionSwitch'
import { CatalogHeatPicker, CatalogMetricControls } from '../components/MetricPicker'
import { PlaceHeading } from '../components/PlaceHeading'
import { HeatLegend, TerritoryMap, type OverlayCom } from '../components/TerritoryMap'
import { populationIsApproximate } from '../components/TimeTravel'
import { formatKm, formatLatLon } from '../geo'
import { PAST_HEAT_STOPS } from '../heatmap'
import { METRIC_ORDER, formatMass, metricDef, noDataMessage } from '../metrics'
import { regionForCategory } from '../regions'
import { routeHref } from '../router'

type Props = {
  /** Capitals catalog defaults Play to the capital and stays on Cap paths. */
  game: DailyKind
  id: string
  /** Category the user came from, for the back link */
  category: string | null
  /** Time travel: this territory as it was on 1 January of this year */
  year: number | null
}

export function CatalogTerritory({ game, id, category, year }: Props) {
  const [detail, setDetail] = useState<CatalogDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [heatMetric, setHeatMetric] = useState<MetricId>('population')
  const [heatDensity, setHeatDensity] = useState<DensityGrid[] | null>(null)
  /** Metric the painted grids belong to — swap with density so colors never lead data. */
  const [heatPaintMetric, setHeatPaintMetric] = useState<MetricId>('population')
  const [visibleComs, setVisibleComs] = useState<Set<MetricId>>(() => new Set(['population']))
  const [showCapital, setShowCapital] = useState(game === 'capitals')
  const [missingNotice, setMissingNotice] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setDetail(null)
    setError(null)
    setHeatMetric('population')
    setHeatPaintMetric('population')
    setHeatDensity(null)
    setVisibleComs(new Set(['population']))
    setShowCapital(game === 'capitals')
    setMissingNotice(null)
    api
      .getCatalogDetail(id, year)
      .then((d) => {
        if (cancelled) return
        setDetail(d)
        setHeatDensity(d.density)
        setHeatPaintMetric(d.metric ?? 'population')
        // Keep missing metrics unselected by default (users can still toggle them on).
        setVisibleComs(d.coms && d.coms.population === null ? new Set() : new Set(['population']))
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Something went wrong.')
      })
    return () => {
      cancelled = true
    }
  }, [id, year, game])

  /** Metrics with a real CoM (heat map + Play). */
  const withData = useMemo<MetricId[]>(() => {
    if (!detail?.coms) return ['population']
    return METRIC_ORDER.filter((m) => detail.coms?.[m])
  }, [detail])

  /** Built metrics present in `coms`, including null = no mass here. */
  const catalogMetrics = useMemo<MetricId[]>(() => {
    if (!detail?.coms) return ['population']
    return METRIC_ORDER.filter((m) => m in (detail.coms ?? {}))
  }, [detail])

  const missingMetrics = useMemo(() => {
    if (!detail?.coms) return new Set<MetricId>()
    return new Set(METRIC_ORDER.filter((m) => detail.coms?.[m] === null))
  }, [detail])

  // Swap heat grids when the catalog heat picker changes. Detail already includes
  // grids for `detail.metric` (people by default) — don't blank those out.
  useEffect(() => {
    if (!detail || year) return
    const detailMetric = detail.metric ?? 'population'
    if (heatMetric === detailMetric) {
      setHeatDensity(detail.density)
      setHeatPaintMetric(detailMetric)
      return
    }
    if (!withData.includes(heatMetric)) {
      setHeatMetric('population')
      return
    }
    let cancelled = false
    api
      .getCatalogDensity(id, heatMetric)
      .then((r) => {
        if (cancelled) return
        setHeatDensity(r.density)
        setHeatPaintMetric(heatMetric)
      })
      .catch(() => {
        if (cancelled) return
        setHeatDensity([])
        setHeatPaintMetric(heatMetric)
      })
    return () => {
      cancelled = true
    }
  }, [detail, heatMetric, id, year, withData])

  const { territory } = detail ?? {}
  const name = territory && (year ? `${territory.name} (${year})` : territory.name)
  // Picker can move ahead of the fetch; paint + legend stay on the loaded metric.
  const heat = year ? metricDef('population') : metricDef(heatPaintMetric)
  const selectedHeat = year ? metricDef('population') : metricDef(heatMetric)
  const heatStops = year ? PAST_HEAT_STOPS : heat.heatStops

  const overlays = useMemo<OverlayCom[]>(() => {
    if (!detail?.coms || year) return []
    const anchor = detail.coms.population?.trueCom ?? detail.trueCom
    let missingIndex = 0
    const metricPins = game === 'capitals' ? [] : METRIC_ORDER.flatMap((m) => {
      if (!visibleComs.has(m)) return []
      if (!(m in detail.coms!)) return []
      const entry = detail.coms?.[m]
      const def = metricDef(m)
      if (!entry) {
        // Anchor at the people CoM; nudge so stacked no-data pins stay clickable.
        const i = missingIndex++
        return [
          {
            id: m,
            point: anchor,
            color: '#9a9a9a',
            label: def.label,
            metric: m,
            missing: true,
            missingMessage: noDataMessage(m),
            pixelOffset: { x: (i % 3) * 18 - 18, y: Math.floor(i / 3) * 18 },
          },
        ]
      }
      // Accent keeps People blue in catalog; game/random still uses the red CoM dot.
      return [{ id: m, point: entry.trueCom, color: def.accent, label: def.label, metric: m }]
    })
    const capitalPins: OverlayCom[] =
      showCapital && detail.capital
        ? detail.capital.points.map((p) => ({
            id: `capital-${p.name}`,
            point: { lat: p.lat, lon: p.lon },
            color: metricDef('capital').accent,
            label: p.name,
            metric: 'capital' as const,
            population: p.population,
            location: territory ? `${territory.name}, ${territory.region}` : p.name,
          }))
        : []
    return [...metricPins, ...capitalPins]
  }, [detail, visibleComs, year, showCapital, game])

  function toggleCom(metric: MetricId) {
    if (missingMetrics.has(metric)) return
    setMissingNotice(null)
    setVisibleComs((prev) => {
      const next = new Set(prev)
      if (next.has(metric)) next.delete(metric)
      else next.add(metric)
      return next
    })
  }

  const activeMass = detail && (year || heatMetric === 'population' ? detail.population : detail.coms?.[heatMetric]?.mass)

  return (
    <div className="catalog-detail rise">
      <a className="back-link" href={routeHref({ page: 'catalog', game, category, year })}>
        ← {category ? (regionForCategory(category)?.title ?? category) : 'Catalog'}
      </a>

      {territory && name && <PlaceHeading name={name} region={territory.region} />}
      {detail?.modernName && <p className="place-modern">Now {detail.modernName}</p>}

      {!year && game === 'com' && (catalogMetrics.length > 1 || detail?.capital) && (
        <>
          <CatalogMetricControls
            available={catalogMetrics}
            visible={visibleComs}
            onToggle={toggleCom}
            missing={missingMetrics}
            disableMissing
            onMissingClick={(m) => setMissingNotice(noDataMessage(m))}
            capitalAvailable={Boolean(detail?.capital)}
            capitalVisible={showCapital}
            onToggleCapital={() => setShowCapital((v) => !v)}
          />
          {missingNotice && (
            <p className="metric-nodata-note" role="status">
              {missingNotice}
            </p>
          )}
        </>
      )}

      <div
        className={`board${detail ? '' : ' is-loading'}${!year && game === 'com' && withData.length > 1 ? ' has-heat-picker' : ''}`}
      >
        {error && (
          <div className="state" role="alert">
            <p className="state-title">Couldn’t load this territory</p>
            <p className="state-body">{error}</p>
          </div>
        )}
        {!detail && !error && (
          <div className="state" role="status" aria-label="Loading territory">
            <EmblemLoader />
          </div>
        )}
        {detail && territory && name && (
          <TerritoryMap
            key={`${territory.id}-${year ?? 'present'}`}
            shape={territory.shape}
            placeName={name}
            label={`${heat.label} heat map of ${name}`}
            density={heatDensity}
            heatStops={heatStops}
            overlayComs={year ? [] : overlays}
            // Time travel keeps the single population CoM + rings. Present uses colored overlays.
            trueCom={year ? detail.trueCom : null}
            sigmaKm={year ? detail.sigmaKm : null}
            comLabel="Population center of mass"
          />
        )}
        {!year && game === 'com' && withData.length > 1 && (
          <CatalogHeatPicker available={withData} value={heatMetric} onChange={setHeatMetric} />
        )}
      </div>

      {detail && territory && (
        <div className="meta">
          <HeatLegend stops={heatStops} low={heat.heatLow} high={heat.heatHigh} />
          {overlays.length > 0 && (
            <ul className="com-swatches" aria-label="Centers of mass on the map">
              {overlays.map((o) => {
                const Icon = metricDef(o.metric).icon
                return (
                  <li key={o.id} className={o.missing ? 'is-nodata' : undefined}>
                    <span
                      className={`com-swatch com-swatch-icon${o.missing ? ' is-nodata' : ''}`}
                      style={{ color: o.color }}
                    >
                      <Icon />
                    </span>
                    {o.label}
                    <span className={`com-swatch-coords${o.missing ? ' is-nodata' : ''}`}>
                      {o.missing ? 'No data' : formatLatLon(o.point)}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          <dl className="facts">
            {year && (
              <div>
                <dt>Center of mass</dt>
                <dd>{formatLatLon(detail.trueCom)}</dd>
              </div>
            )}
            <div>
              <dt>Population</dt>
              <dd>{detail.population.toLocaleString()}</dd>
            </div>
            {!year && detail.capital && (
              <div>
                <dt>Capital</dt>
                <dd>{detail.capital.name}</dd>
              </div>
            )}
            {!year && heatMetric !== 'population' && activeMass != null && (
              <div>
                <dt>{selectedHeat.massLabel}</dt>
                <dd>
                  {typeof activeMass === 'number' ? formatMass(activeMass, selectedHeat.unit) : activeMass}
                </dd>
              </div>
            )}
            <div>
              <dt>Area</dt>
              <dd>{detail.areaKm2.toLocaleString()} km²</dd>
            </div>
            <div>
              <dt>Density</dt>
              <dd>{Math.round(detail.population / detail.areaKm2).toLocaleString()} / km²</dd>
            </div>
            {year && (
              <div className="facts-wide">
                <dt>
                  Spread <span className="no-caps">σ</span> (rings at 1, 2, 3
                  <span className="no-caps">σ</span>)
                </dt>
                <dd>{formatKm(detail.sigmaKm)}</dd>
              </div>
            )}
          </dl>
          {game === 'capitals' && !detail.capital && (
            <p className="source-note">This territory has no capital city to play.</p>
          )}
          {year && (
            <p className="source-note">
              Borders 1 Jan {year}.{' '}
              {populationIsApproximate(year)
                ? 'Population approx. (GHS-POP: 1975–2030, every 5 yrs). '
                : 'Historical population estimate. '}
              ~9 km grid — small places look blocky.
            </p>
          )}
        </div>
      )}
      {detail && territory && (
        <div className="game-actions">
          {game === 'capitals' ? (
            detail.capital ? (
              <a
                className="btn btn-primary"
                href={routeHref({
                  page: 'play',
                  game: 'capitals',
                  id: territory.id,
                  year: null,
                  metric: 'capital',
                })}
              >
                Play {territory.name} · Capital
              </a>
            ) : null
          ) : (
            <a
              className="btn btn-primary"
              href={routeHref({
                page: 'play',
                game: 'com',
                id: territory.id,
                year,
                metric: year ? 'population' : withData.includes(heatMetric) ? heatMetric : 'population',
              })}
            >
              Play{' '}
              {year
                ? `${territory.name} (${year})`
                : `${territory.name} · ${metricDef(withData.includes(heatMetric) ? heatMetric : 'population').label}`}
            </a>
          )}
          <GameVersionLink route={{ page: 'territory', game, id, category, year }} />
        </div>
      )}
    </div>
  )
}
