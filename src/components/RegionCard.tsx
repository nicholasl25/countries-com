import { geoMercator, geoPath } from 'd3-geo'
import type { MultiPoint } from 'geojson'
import { useMemo } from 'react'
import type { DailyKind, WorldMap } from '../api'
import type { Region } from '../regions'
import { routeHref } from '../router'

const W = 200
const H = 210
/** Frame the region below the title; the rows overlap its lower edge. */
const MAP_AREA: [[number, number], [number, number]] = [
  [8, 40],
  [W - 8, H * 0.78],
]

type Props = {
  region: Region
  world: WorldMap | null
  /** Number of territories in this region's category */
  count: number
  /** Country names to emphasise on the preview (the playable ones in this region) */
  highlight: Set<string>
  /** Time-travel year; Random keeps playing in that year */
  year: number | null
  /** Which game owns these catalog links */
  game: DailyKind
}

/** Mercator projection framing the region's bounds in the visible part of the card. */
function regionProjection([west, south, east, north]: Region['bounds']) {
  const corners: MultiPoint = {
    type: 'MultiPoint',
    coordinates: [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
    ],
  }
  return geoMercator()
    .fitExtent(MAP_AREA, corners)
    .clipExtent([
      [0, 0],
      [W, H],
    ])
}

export function RegionCard({ region, world, count, highlight, year, game }: Props) {
  const shapes = useMemo(() => {
    if (!world) return []
    const path = geoPath(regionProjection(region.bounds))
    return world.features.map((f, i) => ({
      key: `${f.properties.name ?? 'feature'}-${i}`,
      d: path(f) ?? '',
      highlighted: highlight.has(f.properties.name ?? ''),
    }))
  }, [world, region.bounds, highlight])

  const empty = count === 0

  return (
    <article className={`region-card${empty ? ' is-empty' : ''}`}>
      <svg
        className="region-map"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        {shapes.map((s) => (
          <path key={s.key} d={s.d} className={s.highlighted ? 'is-highlighted' : undefined} />
        ))}
      </svg>

      <h2 className="region-title">{region.title}</h2>

      <div className="region-rows">
        {empty ? (
          <span className="region-row is-disabled">
            <span>{region.itemLabel}</span>
            <span className="region-stat">Soon</span>
          </span>
        ) : (
          <>
            <a className="region-row" href={routeHref({ page: 'catalog', game, category: region.category, year })}>
              <span>{region.itemLabel}</span>
              <span className="region-stat">{count}</span>
            </a>
            {!(game === 'capitals' && region.category === 'Continents') && (
              <a
                className="region-row"
                href={routeHref({
                  page: 'random',
                  game,
                  category: region.category,
                  year,
                  metric: game === 'capitals' ? 'capital' : 'population',
                })}
              >
                <span>Play random</span>
                <span className="region-stat region-play" aria-hidden="true" />
              </a>
            )}
          </>
        )}
      </div>
    </article>
  )
}
