import {
  geoAzimuthalEqualArea,
  geoCentroid,
  geoCircle,
  geoContains,
  geoPath,
  type GeoProjection,
} from 'd3-geo'
import type { DensityGrid, LatLon, TerritoryShape } from './api'

const KM_PER_DEGREE = (Math.PI * 6371) / 180

/** e.g. "46.313° N, 2.691° E", or "46.31°N 2.69°E" when `compact` */
export function formatLatLon({ lat, lon }: LatLon, compact = false): string {
  const part = (value: number, positive: string, negative: string) =>
    `${Math.abs(value).toFixed(compact ? 2 : 3)}°${compact ? '' : ' '}${value >= 0 ? positive : negative}`
  return `${part(lat, 'N', 'S')}${compact ? ' ' : ', '}${part(lon, 'E', 'W')}`
}

/** Opens Google Maps with a pin at the point (it shows the nearest address or
 * place). 4 decimals is ~11 m, the precision answers are stored at. */
export function googleMapsUrl({ lat, lon }: LatLon): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(4)},${lon.toFixed(4)}`
}

/** Opens Apple Maps with a pin at the point, labelled `label` (Google Maps
 * links can't label a coordinate pin). */
export function appleMapsUrl({ lat, lon }: LatLon, label: string): string {
  return `https://maps.apple.com/?ll=${lat.toFixed(4)},${lon.toFixed(4)}&q=${encodeURIComponent(label)}`
}

/** e.g. "312 km", "4.2 km" */
export function formatKm(km: number): string {
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-US')} km`
}

export const MAP_WIDTH = 480
export const MAP_HEIGHT = 360
const PADDING = 16

/**
 * Converts between lat/lon and SVG coordinates for one territory, using an
 * equal-area projection centered on the territory so shapes aren't distorted.
 */
export type MapProjection = {
  width: number
  height: number
  path: string
  toXY(p: LatLon): { x: number; y: number }
  /** Inverse of `toXY`, whether or not the point is inside the territory. */
  unproject(x: number, y: number): LatLon | null
  /** SVG path of a circle on the Earth's surface (great-circle radius). */
  circle(center: LatLon, radiusKm: number): string
  /** SVG/canvas path string for any GeoJSON feature under this projection. */
  pathFor(feature: TerritoryShape): string
}

type FitTarget = TerritoryShape | { type: 'FeatureCollection'; features: TerritoryShape[] }

export function createMapProjection(
  shape: FitTarget,
  width: number = MAP_WIDTH,
  height: number = MAP_HEIGHT,
  padding: number = PADDING,
): MapProjection {
  const fitTarget = shape
  const [lon, lat] = geoCentroid(fitTarget as TerritoryShape)
  const projection: GeoProjection = geoAzimuthalEqualArea()
    .rotate([-lon, -lat])
    .fitExtent(
      [
        [padding, padding],
        [width - padding, height - padding],
      ],
      fitTarget,
    )
  const toPath = geoPath(projection)
  const primary = shape.type === 'FeatureCollection' ? shape.features[0] : shape

  return {
    width,
    height,
    path: primary ? (toPath(primary) ?? '') : '',
    pathFor(feature) {
      return toPath(feature) ?? ''
    },
    toXY({ lat, lon }) {
      const [x, y] = projection([lon, lat]) ?? [NaN, NaN]
      return { x, y }
    },
    unproject(x, y) {
      const lonLat = projection.invert?.([x, y])
      return lonLat ? { lon: lonLat[0], lat: lonLat[1] } : null
    },
    circle(center, radiusKm) {
      const circle = geoCircle()
        .center([center.lon, center.lat])
        .radius(Math.min(radiusKm / KM_PER_DEGREE, 179))
        .precision(1)
      return toPath(circle()) ?? ''
    },
  }
}

/**
 * Mass-weighted CoM of density cells that fall inside `shape`.
 * Used to move present-day forest/lights/cows with historical borders.
 */
export function densityComInShape(grids: DensityGrid[], shape: TerritoryShape): LatLon | null {
  let x = 0
  let y = 0
  let z = 0
  let mass = 0
  for (const grid of grids) {
    const values = Uint8Array.from(atob(grid.values), (c) => c.charCodeAt(0))
    const cellLon = (grid.east - grid.west) / grid.width
    const cellLat = (grid.north - grid.south) / grid.height
    for (let row = 0; row < grid.height; row++) {
      const lat = grid.north - (row + 0.5) * cellLat
      const φ = (lat * Math.PI) / 180
      const cosLat = Math.cos(φ)
      const sinLat = Math.sin(φ)
      for (let col = 0; col < grid.width; col++) {
        const w = values[row * grid.width + col]
        if (!w) continue
        let lon = grid.west + (col + 0.5) * cellLon
        if (lon > 180) lon -= 360
        if (!geoContains(shape, [lon, lat])) continue
        const λ = (lon * Math.PI) / 180
        x += w * cosLat * Math.cos(λ)
        y += w * cosLat * Math.sin(λ)
        z += w * sinLat
        mass += w
      }
    }
  }
  if (mass <= 0) return null
  const r = Math.hypot(x, y, z)
  if (r === 0) return null
  return {
    lat: (Math.asin(z / r) * 180) / Math.PI,
    lon: (Math.atan2(y, x) * 180) / Math.PI,
  }
}
