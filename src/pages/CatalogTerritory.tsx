import { useEffect, useState } from 'react'
import { api, type CatalogDetail } from '../api'
import { PlaceHeading } from '../components/PlaceHeading'
import { HeatLegend, TerritoryMap } from '../components/TerritoryMap'
import { populationIsApproximate } from '../components/TimeTravel'
import { formatKm, formatLatLon } from '../geo'
import { HEAT_STOPS, PAST_HEAT_STOPS } from '../heatmap'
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

  useEffect(() => {
    setDetail(null)
    setError(null)
    api
      .getCatalogDetail(id, year)
      .then(setDetail)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Something went wrong.'))
  }, [id, year])

  const { territory } = detail ?? {}
  const name = territory && (year ? `${territory.name} (${year})` : territory.name)
  const heatStops = year ? PAST_HEAT_STOPS : HEAT_STOPS

  return (
    <div className="catalog-detail rise">
      <a className="back-link" href={routeHref({ page: 'catalog', category, year })}>
        ← {category ? (regionForCategory(category)?.title ?? category) : 'Catalog'}
      </a>

      {territory && name && <PlaceHeading name={name} region={territory.region} />}
      {detail?.modernName && <p className="place-modern">Now {detail.modernName}</p>}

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
            label={`Population heat map of ${name}`}
            trueCom={detail.trueCom}
            sigmaKm={detail.sigmaKm}
            density={detail.density}
            heatStops={heatStops}
          />
        )}
      </div>

      {detail && territory && (
        <div className="meta">
          <HeatLegend stops={heatStops} />
          <dl className="facts">
            <div>
              <dt>Center of mass</dt>
              <dd>{formatLatLon(detail.trueCom)}</dd>
            </div>
            <div>
              <dt>Population</dt>
              <dd>{detail.population.toLocaleString()}</dd>
            </div>
            <div>
              <dt>Area</dt>
              <dd>{detail.areaKm2.toLocaleString()} km²</dd>
            </div>
            <div>
              <dt>Density</dt>
              <dd>{Math.round(detail.population / detail.areaKm2).toLocaleString()} / km²</dd>
            </div>
            <div className="facts-wide">
              <dt>
                Spread <span className="no-caps">σ</span> (rings at 1, 2, 3
                <span className="no-caps">σ</span>)
              </dt>
              <dd>{formatKm(detail.sigmaKm)}</dd>
            </div>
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
          <a className="btn btn-primary" href={routeHref({ page: 'play', id: territory.id, year })}>
            Play {year ? `${territory.name} (${year})` : territory.name}
          </a>
        </div>
      )}
    </div>
  )
}
