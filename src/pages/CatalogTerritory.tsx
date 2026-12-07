import { useEffect, useMemo, useState } from 'react'
import { api, type CatalogDetail, type DensityGrid, type MetricId } from '../api'
import { CatalogMetricControls } from '../components/MetricPicker'
import { PlaceHeading } from '../components/PlaceHeading'
import { HeatLegend, TerritoryMap, type OverlayCom } from '../components/TerritoryMap'
import { populationIsApproximate } from '../components/TimeTravel'
import { formatKm, formatLatLon } from '../geo'
import { PAST_HEAT_STOPS } from '../heatmap'
import { METRIC_ORDER, metricDef } from '../metrics'
import { regionForCategory } from '../regions'
import { routeHref } from '../router'

type Props = {
  id: string
  /** Category the user came from, for the back link */
  category: string | null
  /** Time travel: this territory as it was on 1 January of this year */
  year: number | null
}

export function CatalogTerritory({ id, category, year }: Props) {
  const [detail, setDetail] = useState<CatalogDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [heatMetric, setHeatMetric] = useState<MetricId>('population')
  const [heatDensity, setHeatDensity] = useState<DensityGrid[] | null>(null)
  const [visibleComs, setVisibleComs] = useState<Set<MetricId>>(() => new Set(['population']))

  useEffect(() => {
    setDetail(null)
    setError(null)
    setHeatMetric('population')
    setHeatDensity(null)
    setVisibleComs(new Set(['population']))
    api
      .getCatalogDetail(id, year)
      .then((d) => {
        setDetail(d)
        setHeatDensity(d.density)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Something went wrong.'))
  }, [id, year])

  const available = useMemo<MetricId[]>(() => {
    if (!detail?.coms) return ['population']
    return METRIC_ORDER.filter((m) => detail.coms?.[m])
  }, [detail])

  useEffect(() => {
    if (!detail || year || heatMetric === detail.metric) {
      if (detail && heatMetric === detail.metric) setHeatDensity(detail.density)
      return
    }
    let cancelled = false
    setHeatDensity(null)
    api
      .getCatalogDensity(id, heatMetric)
      .then((r) => {
        if (!cancelled) setHeatDensity(r.density)
      })
      .catch(() => {
        if (!cancelled) setHeatDensity([])
      })
    return () => {
      cancelled = true
    }
  }, [detail, heatMetric, id, year])

  const { territory } = detail ?? {}
  const name = territory && (year ? `${territory.name} (${year})` : territory.name)
  const heat = year ? metricDef('population') : metricDef(heatMetric)
  const heatStops = year ? PAST_HEAT_STOPS : heat.heatStops

  const overlays = useMemo<OverlayCom[]>(() => {
    if (!detail?.coms || year) return []
    return METRIC_ORDER.flatMap((m) => {
      if (!visibleComs.has(m)) return []
      const entry = detail.coms?.[m]
      if (!entry) return []
      const def = metricDef(m)
      return [{ id: m, point: entry.trueCom, color: def.comColor, label: def.label }]
    })
  }, [detail, visibleComs, year])

  function toggleCom(metric: MetricId) {
    setVisibleComs((prev) => {
      const next = new Set(prev)
      if (next.has(metric)) {
        if (next.size > 1) next.delete(metric)
      } else {
        next.add(metric)
      }
      return next
    })
  }

  const activeMass = detail && (year || heatMetric === 'population' ? detail.population : detail.coms?.[heatMetric]?.mass)

  return (
    <div className="catalog-detail rise">
      <a className="back-link" href={routeHref({ page: 'catalog', category, year })}>
        ← {category ? (regionForCategory(category)?.title ?? category) : 'Catalog'}
      </a>

      {territory && name && <PlaceHeading name={name} region={territory.region} />}
      {detail?.modernName && <p className="place-modern">Now {detail.modernName}</p>}

      {!year && available.length > 1 && (
        <CatalogMetricControls
          available={available}
          visible={visibleComs}
          onToggle={toggleCom}
          heatMetric={heatMetric}
          onHeatChange={setHeatMetric}
        />
      )}

      <div className={`board${detail ? '' : ' is-loading'}`}>
        {error && (
          <div className="state" role="alert">
            <p className="state-title">Couldn’t load this territory</p>
            <p className="state-body">{error}</p>
          </div>
        )}
        {!detail && !error && (
          <div className="state" role="status">
            <div className="skeleton-map" />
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
      </div>

      {detail && territory && (
        <div className="meta">
          <HeatLegend stops={heatStops} low={heat.heatLow} high={heat.heatHigh} />
          {overlays.length > 0 && (
            <ul className="com-swatches" aria-label="Centers of mass on the map">
              {overlays.map((o) => (
                <li key={o.id}>
                  <span className="com-swatch" style={{ background: o.color }} />
                  {o.label}
                  <span className="com-swatch-coords">{formatLatLon(o.point)}</span>
                </li>
              ))}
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
            {!year && heatMetric !== 'population' && activeMass != null && (
              <div>
                <dt>{heat.massLabel}</dt>
                <dd>{typeof activeMass === 'number' ? activeMass.toLocaleString() : activeMass}</dd>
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
          {year && (
            <p className="source-note">
              Borders on 1 January {year}.{' '}
              {populationIsApproximate(year)
                ? 'Population is approximate: the measured grid (GHS-POP) only covers 1975–2030, every 5 years. '
                : 'Population is a historical estimate. '}
              It’s drawn on a ~9 km grid, so small places look blocky.
            </p>
          )}
          <a
            className="btn btn-primary"
            href={routeHref({
              page: 'play',
              id: territory.id,
              year,
              metric: year ? 'population' : heatMetric,
            })}
          >
            Play {year ? `${territory.name} (${year})` : `${territory.name} · ${heat.label}`}
          </a>
        </div>
      )}
    </div>
  )
}
