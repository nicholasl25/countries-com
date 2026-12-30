import type { DensityGrid } from './api'
import { MAP_HEIGHT, MAP_WIDTH, type MapProjection } from './geo'

/** Color stops from sparse to dense; the first matches the territory fill (`--land`). */
export const HEAT_STOPS = ['#1d5fd1', '#1fa7c9', '#8fdc5a', '#ffd23f', '#fff6d5']
/** The same for time travel, where the territory fill is red. */
export const PAST_HEAT_STOPS = ['#c62828', '#e8590c', '#f59f00', '#ffd23f', '#fff6d5']
/** Neutral land tone for diverging population-change maps (0 / unpopulated). */
export const CHANGE_NEUTRAL = '#f0f0ec'
/** Diverging red → neutral → green stops for population decrease / increase reels. */
export const CHANGE_HEAT_STOPS = [
  '#8f1414',
  '#c62828',
  '#ea5b56',
  '#f6b8b5',
  CHANGE_NEUTRAL,
  '#b6e4bc',
  '#41a64c',
  '#1b7f3a',
  '#0c4b20',
]
/** Cooler (blue) → unchanged → warmer (red). */
export const TEMP_CHANGE_STOPS = [
  '#08306b',
  '#2171b5',
  '#6baed6',
  '#c6dbef',
  CHANGE_NEUTRAL,
  '#fcbba1',
  '#fb6a4a',
  '#cb181d',
  '#67000d',
]
/** Drier (tan) → unchanged → wetter (blue). */
export const PRECIP_CHANGE_STOPS = [
  '#543005',
  '#8c510a',
  '#bf812d',
  '#dfc27d',
  CHANGE_NEUTRAL,
  '#9ecae1',
  '#4292c6',
  '#2171b5',
  '#08306b',
]
/** Lower fossil CO2 (green) → unchanged → higher fossil CO2 (rust). */
export const CARBON_CHANGE_STOPS = [
  '#00441b',
  '#238b45',
  '#74c476',
  '#c7e9c0',
  CHANGE_NEUTRAL,
  '#fdd0a2',
  '#f16913',
  '#d94801',
  '#7f2704',
]

const palettes = new Map<readonly string[], Uint8ClampedArray>()

function palette(stops: readonly string[]): Uint8ClampedArray {
  const cached = palettes.get(stops)
  if (cached) return cached
  const rgb = stops.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))
  const built = new Uint8ClampedArray(256 * 3)
  // Index 0 = no mass → sparse end of the scale (so empty cells match the legend,
  // even when the underlying territory fill is a different theme color).
  for (let c = 0; c < 3; c++) built[c] = rgb[0][c]
  for (let v = 1; v < 256; v++) {
    const t = ((v - 1) / 254) * (rgb.length - 1)
    const i = Math.min(Math.floor(t), rgb.length - 2)
    const f = t - i
    for (let c = 0; c < 3; c++) built[v * 3 + c] = rgb[i][c] + (rgb[i + 1][c] - rgb[i][c]) * f
  }
  palettes.set(stops, built)
  return built
}

/**
 * How far (in coarse cells) an empty sample may borrow from neighbors.
 * Coarse metrics (forest ~10–50 km) leave a jagged empty fringe inside the
 * vector border; pulling from nearby non-zero cells closes that gap without
 * filling real empty interiors (those stay 0 past this radius).
 */
const EMPTY_FILL_RADIUS = 2

/** Value at (row, col), or the nearest non-zero neighbor within `EMPTY_FILL_RADIUS`. */
function sampleCell(values: Uint8Array, width: number, height: number, row: number, col: number): number {
  const at = values[row * width + col]
  if (at) return at
  let best = 0
  let bestDist = Infinity
  for (let dr = -EMPTY_FILL_RADIUS; dr <= EMPTY_FILL_RADIUS; dr++) {
    for (let dc = -EMPTY_FILL_RADIUS; dc <= EMPTY_FILL_RADIUS; dc++) {
      if (dr === 0 && dc === 0) continue
      const r = row + dr
      const c = col + dc
      if (r < 0 || c < 0 || r >= height || c >= width) continue
      const n = values[r * width + c]
      if (!n) continue
      const dist = dr * dr + dc * dc
      if (dist < bestDist || (dist === bestDist && n > best)) {
        bestDist = dist
        best = n
      }
    }
  }
  return best
}

/**
 * Precomputes the inverse projection for every pixel once, so rendering a
 * sequence of frames on the same `MapProjection` (e.g. a reel) skips repeated
 * `map.unproject()` calls and PNG data-URL encode/decode round-trips.
 */
export function createHeatmapRenderer(
  map: MapProjection,
  scale = 1,
): (grids: DensityGrid[], stops?: readonly string[]) => HTMLCanvasElement | null {
  const mapW = map.width ?? MAP_WIDTH
  const mapH = map.height ?? MAP_HEIGHT
  const pixelWidth = Math.round(mapW * scale)
  const pixelHeight = Math.round(mapH * scale)
  const total = pixelWidth * pixelHeight
  const lons = new Float32Array(total)
  const lats = new Float32Array(total)
  let idx = 0
  for (let py = 0; py < pixelHeight; py++) {
    const y = (py + 0.5) / scale
    for (let px = 0; px < pixelWidth; px++) {
      const p = map.unproject((px + 0.5) / scale, y)
      if (p) {
        lons[idx] = p.lon
        lats[idx] = p.lat
      } else {
        lons[idx] = NaN
      }
      idx++
    }
  }

  return (grids: DensityGrid[], stops: readonly string[] = HEAT_STOPS): HTMLCanvasElement | null => {
    const colors = palette(stops)
    const decoded = grids.map((grid) => ({
      grid,
      values: Uint8Array.from(atob(grid.values), (c) => c.charCodeAt(0)),
      invCellLon: grid.width / (grid.east - grid.west),
      invCellLat: grid.height / (grid.north - grid.south),
    }))

    const canvas = document.createElement('canvas')
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const image = ctx.createImageData(pixelWidth, pixelHeight)
    const data = image.data

    for (let i = 0; i < total; i++) {
      const rawLon = lons[i]
      if (rawLon !== rawLon) continue // NaN
      const lat = lats[i]
      for (const { grid, values, invCellLon, invCellLat } of decoded) {
        const lon = rawLon < grid.west ? rawLon + 360 : rawLon
        const col = Math.floor((lon - grid.west) * invCellLon)
        const row = Math.floor((grid.north - lat) * invCellLat)
        if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue
        const v = sampleCell(values, grid.width, grid.height, row, col)
        const o = i * 4
        data[o] = colors[v * 3]
        data[o + 1] = colors[v * 3 + 1]
        data[o + 2] = colors[v * 3 + 2]
        data[o + 3] = 255
        break
      }
    }

    ctx.putImageData(image, 0, 0)
    return canvas
  }
}

/**
 * Diverging heatmap renderer for population-change grids:
 *   0       = unpopulated / neutral
 *   1..127  = decrease (red)
 *   128     = no change (neutral)
 *   129..255 = increase (green)
 * Samples cells directly without neighbor-borrowing so growth/decline edges stay sharp.
 */
export function createDivergingHeatmapRenderer(
  map: MapProjection,
  scale = 1,
): (grids: DensityGrid[], stops?: readonly string[]) => HTMLCanvasElement | null {
  const mapW = map.width ?? MAP_WIDTH
  const mapH = map.height ?? MAP_HEIGHT
  const pixelWidth = Math.round(mapW * scale)
  const pixelHeight = Math.round(mapH * scale)
  const total = pixelWidth * pixelHeight
  const lons = new Float32Array(total)
  const lats = new Float32Array(total)
  let idx = 0
  for (let py = 0; py < pixelHeight; py++) {
    const y = (py + 0.5) / scale
    for (let px = 0; px < pixelWidth; px++) {
      const p = map.unproject((px + 0.5) / scale, y)
      if (p) {
        lons[idx] = p.lon
        lats[idx] = p.lat
      } else {
        lons[idx] = NaN
      }
      idx++
    }
  }

  return (grids: DensityGrid[], stops: readonly string[] = CHANGE_HEAT_STOPS): HTMLCanvasElement | null => {
    const colors = palette(stops)
    const neutral = [
      parseInt(CHANGE_NEUTRAL.slice(1, 3), 16),
      parseInt(CHANGE_NEUTRAL.slice(3, 5), 16),
      parseInt(CHANGE_NEUTRAL.slice(5, 7), 16),
    ]
    const decoded = grids.map((grid) => ({
      grid,
      values: Uint8Array.from(atob(grid.values), (c) => c.charCodeAt(0)),
      invCellLon: grid.width / (grid.east - grid.west),
      invCellLat: grid.height / (grid.north - grid.south),
    }))

    const canvas = document.createElement('canvas')
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const image = ctx.createImageData(pixelWidth, pixelHeight)
    const data = image.data

    for (let i = 0; i < total; i++) {
      const rawLon = lons[i]
      if (rawLon !== rawLon) continue
      const lat = lats[i]
      for (const { grid, values, invCellLon, invCellLat } of decoded) {
        const lon = rawLon < grid.west ? rawLon + 360 : rawLon
        const col = Math.floor((lon - grid.west) * invCellLon)
        const row = Math.floor((grid.north - lat) * invCellLat)
        if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue
        const v = values[row * grid.width + col]
        const o = i * 4
        if (v === 0) {
          data[o] = neutral[0]
          data[o + 1] = neutral[1]
          data[o + 2] = neutral[2]
        } else {
          data[o] = colors[v * 3]
          data[o + 1] = colors[v * 3 + 1]
          data[o + 2] = colors[v * 3 + 2]
        }
        data[o + 3] = 255
        break
      }
    }

    ctx.putImageData(image, 0, 0)
    return canvas
  }
}

/** Land-use class colors: 1 other, 2 cropland, 3 pasture, 4 rangeland. */
export const LANDUSE_COLORS: Record<number, string> = {
  1: '#d9d0c1',
  2: '#e0b43a',
  3: '#7cb342',
  4: '#8d6e63',
}

/** Rural (light gray, still visible on white paper) → urban (black). */
export const URBAN_HEAT_STOPS = ['#c8c8c8', '#6e6e6e', '#000000']
export const ELEVATION_STOPS = ['#2e7d32', '#c0ca33', '#f9a825', '#8d6e63', '#f5f5f5']
/** Cold (blue) → mild → hot (red). */
export const TEMP_STOPS = ['#08306b', '#4292c6', '#f7f7f7', '#fb6a4a', '#a50f15']
/** Dry (pale tan) → wet (deep blue). */
export const PRECIP_STOPS = ['#f6efe4', '#dfc27d', '#9ecae1', '#3182bd', '#08306b']

/**
 * Categorical heatmap: each byte is a class id. Empty (0) stays transparent-ready
 * as a flat fill; neighboring classes are never borrowed.
 */
export function createCategoricalHeatmapRenderer(
  map: MapProjection,
  scale = 1,
): (grids: DensityGrid[], colors?: Record<number, string>) => HTMLCanvasElement | null {
  const mapW = map.width ?? MAP_WIDTH
  const mapH = map.height ?? MAP_HEIGHT
  const pixelWidth = Math.round(mapW * scale)
  const pixelHeight = Math.round(mapH * scale)
  const total = pixelWidth * pixelHeight
  const lons = new Float32Array(total)
  const lats = new Float32Array(total)
  let idx = 0
  for (let py = 0; py < pixelHeight; py++) {
    const y = (py + 0.5) / scale
    for (let px = 0; px < pixelWidth; px++) {
      const p = map.unproject((px + 0.5) / scale, y)
      if (p) {
        lons[idx] = p.lon
        lats[idx] = p.lat
      } else {
        lons[idx] = NaN
      }
      idx++
    }
  }

  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

  return (grids: DensityGrid[], colors: Record<number, string> = LANDUSE_COLORS): HTMLCanvasElement | null => {
    const lut = new Uint8ClampedArray(256 * 3)
    for (const [key, hex] of Object.entries(colors)) {
      const rgb = parse(hex)
      const v = Number(key)
      lut[v * 3] = rgb[0]
      lut[v * 3 + 1] = rgb[1]
      lut[v * 3 + 2] = rgb[2]
    }
    const decoded = grids.map((grid) => ({
      grid,
      values: Uint8Array.from(atob(grid.values), (c) => c.charCodeAt(0)),
      invCellLon: grid.width / (grid.east - grid.west),
      invCellLat: grid.height / (grid.north - grid.south),
    }))

    const canvas = document.createElement('canvas')
    canvas.width = pixelWidth
    canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    const image = ctx.createImageData(pixelWidth, pixelHeight)
    const data = image.data

    for (let i = 0; i < total; i++) {
      const rawLon = lons[i]
      if (rawLon !== rawLon) continue
      const lat = lats[i]
      for (const { grid, values, invCellLon, invCellLat } of decoded) {
        const lon = rawLon < grid.west ? rawLon + 360 : rawLon
        const col = Math.floor((lon - grid.west) * invCellLon)
        const row = Math.floor((grid.north - lat) * invCellLat)
        if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue
        const v = values[row * grid.width + col]
        if (!v) break
        const o = i * 4
        data[o] = lut[v * 3]
        data[o + 1] = lut[v * 3 + 1]
        data[o + 2] = lut[v * 3 + 2]
        data[o + 3] = 255
        break
      }
    }

    ctx.putImageData(image, 0, 0)
    return canvas
  }
}

/**
 * Renders the density grids into the map's projection, returning a PNG data URL
 * the size of the map times `scale`. Empty cells use the sparse end of `stops`
 * (sparse end of the scale), except a thin border fringe that borrows from
 * neighboring non-zero cells so coarse data meets the vector outline.
 */
export function renderHeatmap(
  map: MapProjection,
  grids: DensityGrid[],
  scale = 2,
  stops: readonly string[] = HEAT_STOPS,
): string {
  const colors = palette(stops)
  const mapW = map.width ?? MAP_WIDTH
  const mapH = map.height ?? MAP_HEIGHT
  const pixelWidth = mapW * scale
  const pixelHeight = mapH * scale
  const decoded = grids.map((grid) => ({
    grid,
    values: Uint8Array.from(atob(grid.values), (c) => c.charCodeAt(0)),
    cellLon: (grid.east - grid.west) / grid.width,
    cellLat: (grid.north - grid.south) / grid.height,
  }))

  const canvas = document.createElement('canvas')
  canvas.width = pixelWidth
  canvas.height = pixelHeight
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const image = ctx.createImageData(pixelWidth, pixelHeight)

  for (let py = 0; py < pixelHeight; py++) {
    for (let px = 0; px < pixelWidth; px++) {
      const p = map.unproject((px + 0.5) / scale, (py + 0.5) / scale)
      if (!p) continue
      for (const { grid, values, cellLon, cellLat } of decoded) {
        // Grids for territories crossing the antimeridian run past 180° east.
        const lon = p.lon < grid.west ? p.lon + 360 : p.lon
        const col = Math.floor((lon - grid.west) / cellLon)
        const row = Math.floor((grid.north - p.lat) / cellLat)
        if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue
        const v = sampleCell(values, grid.width, grid.height, row, col)
        const o = (py * pixelWidth + px) * 4
        image.data[o] = colors[v * 3]
        image.data[o + 1] = colors[v * 3 + 1]
        image.data[o + 2] = colors[v * 3 + 2]
        image.data[o + 3] = 255
        break
      }
    }
  }

  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL()
}
