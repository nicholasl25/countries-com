import type { LatLon } from '../api'

/** Hold the first frame before the map starts moving. */
export const REEL_OPENING_MS = 1500

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function lerpLatLon(a: LatLon, b: LatLon, t: number): LatLon {
  let dLon = b.lon - a.lon
  if (dLon > 180) dLon -= 360
  if (dLon < -180) dLon += 360
  return { lat: lerp(a.lat, b.lat, t), lon: a.lon + dLon * t }
}

export function haversineKm(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLon = toRad(b.lon - a.lon)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)))
}

const WINDS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']

export function compassFromTo(a: LatLon, b: LatLon): string {
  const toRad = (d: number) => (d * Math.PI) / 180
  const lat1 = toRad(a.lat)
  const lat2 = toRad(b.lat)
  let dLon = b.lon - a.lon
  if (dLon > 180) dLon -= 360
  if (dLon < -180) dLon += 360
  const y = Math.sin(toRad(dLon)) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(toRad(dLon))
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
  return WINDS[Math.round(deg / 45) % 8]
}

export function formatCompact(n: number): string {
  const abs = Math.abs(n)
  if (abs >= 1_000_000_000) return `${(abs / 1_000_000_000).toFixed(2).replace(/\.?0+$/, '')}B`
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(abs >= 100_000_000 ? 1 : 2).replace(/\.?0+$/, '')}M`
  if (abs >= 10_000) return `${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`
  return Math.round(abs).toLocaleString('en-US')
}

export type ReelSpan = {
  from: number
  to: number
  t: number
  opening: boolean
}

/** Map elapsed playback time onto a from→to snapshot pair. */
export function reelSpanAt(
  frameCount: number,
  elapsed: number,
  stepMs: number,
  openingMs = REEL_OPENING_MS,
): ReelSpan {
  if (frameCount <= 1) return { from: 0, to: 0, t: 0, opening: elapsed < openingMs }
  if (elapsed <= openingMs) return { from: 0, to: 0, t: 0, opening: true }
  const motion = elapsed - openingMs
  const lastStart = (frameCount - 1) * stepMs
  if (motion >= lastStart) {
    return { from: frameCount - 1, to: frameCount - 1, t: 1, opening: false }
  }
  const from = Math.min(frameCount - 2, Math.max(0, Math.floor(motion / stepMs)))
  const rawT = (motion - from * stepMs) / stepMs
  return { from, to: from + 1, t: easeInOutCubic(Math.max(0, Math.min(1, rawT))), opening: false }
}

export function reelContentDurationMs(
  frameCount: number,
  stepMs: number,
  outroMs: number,
  openingMs = REEL_OPENING_MS,
): number {
  if (frameCount <= 0) return openingMs + outroMs
  return openingMs + Math.max(0, frameCount - 1) * stepMs + outroMs
}

/** Elapsed time that parks playback on a discrete snapshot (after the opening hold). */
export function reelElapsedForFrame(idx: number, stepMs: number, openingMs = REEL_OPENING_MS): number {
  return openingMs + Math.max(0, idx) * stepMs
}

export function fitCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startPx: number,
  minPx: number,
  fontFor: (px: number) => string,
): number {
  let size = startPx
  ctx.font = fontFor(size)
  while (size > minPx && ctx.measureText(text).width > maxWidth) {
    size -= 2
    ctx.font = fontFor(size)
  }
  return size
}
