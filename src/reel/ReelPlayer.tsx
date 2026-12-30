import { Circle, Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { DensityGrid, LatLon, MetricId, ReelFrame, ReelOverlay, ReelOverlayKind, ReelTimeline } from '../api'
import { createMapProjection, densityComInShape, formatKm, type MapProjection } from '../geo'
import { createHeatmapRenderer, ELEVATION_STOPS, PRECIP_STOPS, TEMP_STOPS } from '../heatmap'
import { METRIC_ORDER, METRICS } from '../metrics'
import { drawEndCard, END_CARD_FADE_MS, END_CARD_MS } from './reelEndCard'
import { drawMetricBadge, metricIconImage, type ReelOverlayCom } from './reelIcons'
import {
  compassFromTo,
  formatCompact,
  haversineKm,
  lerp,
  lerpLatLon,
  reelContentDurationMs,
  reelElapsedForFrame,
  reelSpanAt,
} from './reelMotion'

/** Match site tokens: people heat, orange CoM, black land stroke. */
const LAND = '#1d5fd1'
const COM = '#ff4d1a'
const INK = '#000000'
const PAPER = '#ffffff'
const MIST = '#f2f2f2'

/** Export / record resolution (9:16 Shorts). */
export const REEL_W = 1080
export const REEL_H = 1920
/** Titles nearly span the 9:16 frame, with a small side margin. */
export const REEL_TITLE_MAX_W = 1032
const REEL_TITLE_MAX_PX = 88
const REEL_TITLE_MIN_PX = 28

/** Keep the credit off the extreme edges — some Shorts players crop them. */
export const REEL_WORDMARK_Y = 166
export const REEL_YEAR_Y = 398
export const REEL_CREDIT_Y = 1804

/** Short subject line under the wordmark, e.g. "Arizona Precipitation 1890-2025". */
export function reelSubjectTitle(name: string, subject: string, fromYear: number, toYear: number): string {
  return `${name} ${subject} ${fromYear}-${toYear}`
}

export function drawReelTitle(ctx: CanvasRenderingContext2D, title: string, yearInkTop = 320) {
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.fillStyle = INK
  const fontFor = (px: number) => `600 ${px}px Fraunces, "Times New Roman", serif`
  let size = REEL_TITLE_MAX_PX
  ctx.font = fontFor(size)
  while (size > REEL_TITLE_MIN_PX && ctx.measureText(title).width > REEL_TITLE_MAX_W) {
    size -= 1
    ctx.font = fontFor(size)
  }
  const metrics = ctx.measureText(title)
  const ascent = metrics.actualBoundingBoxAscent || size * 0.74
  const descent = metrics.actualBoundingBoxDescent || size * 0.22
  // Equal air above and below the title, including descenders.
  const topBound = REEL_WORDMARK_Y + 34
  const bottomBound = yearInkTop - 34
  const spare = bottomBound - topBound - (ascent + descent)
  const top = topBound + Math.max(0, spare / 2)
  ctx.fillText(title, REEL_W / 2, top + ascent)
}

export function reelHeatSubject(metric: MetricId, overlayKind?: ReelOverlayKind | null): string {
  if (overlayKind === 'precip') return 'Precipitation'
  if (overlayKind === 'temp') return 'Temperature'
  if (overlayKind === 'elevation') return 'Elevation'
  if (metric === 'forest') return 'Forest'
  if (metric === 'lights') return 'Lights'
  if (metric === 'cows') return 'Cows'
  return 'Population'
}

/** On-screen map box inside the 9:16 frame. */
export const MAP_W = 880
export const MAP_H = 880
export const MAP_X = (REEL_W - MAP_W) / 2
export const MAP_Y = 432
/** Heat/path projection size (scaled up when painting — full 960² is too slow). */
const PROJ_W = 480
const PROJ_H = 480
const MAP_SCALE_X = MAP_W / PROJ_W
const MAP_SCALE_Y = MAP_H / PROJ_H

/** Snapshot-to-snapshot interpolation, slightly longer on GHS-only spans. */
const STEP_MS = 1050
/** GHS-only spans (1975–2025) have fewer frames, so each snapshot holds a bit longer. */
const GHS_ONLY_STEP_MS = 1330
const OUTRO_MS = 1200
const FPS = 30

/** Snapshot hold for this reel. GHS-only windows start at 1975. */
export function reelStepMs(fromYear: number, baseStepMs = STEP_MS): number {
  return fromYear >= 1975 ? Math.round((baseStepMs * GHS_ONLY_STEP_MS) / STEP_MS) : baseStepMs
}

type PreparedFrame = {
  frame: ReelFrame
  heat: HTMLCanvasElement | null
  overlayHeat: HTMLCanvasElement | null
  path: string
  path2d: Path2D | null
  overlayComs: Partial<Record<MetricId, LatLon | null>>
}

export type ReelLayerOptions = {
  /** Which heat map fills the territory (population animates; others are present-day static). */
  heatMetric: MetricId
  /** Density grids for a non-population heat map (present-day). */
  heatDensity: DensityGrid[] | null
  /** Which CoM markers to show (population = migrating trail). */
  visibleComs: MetricId[]
  /** Present-day overlay CoMs (forest / lights / cows). */
  overlays: ReelOverlayCom[]
  /** Static elevation / climate wash under the heat map. */
  overlayKind?: ReelOverlayKind | null
  overlay?: ReelOverlay | null
}

const OVERLAY_STOPS: Record<ReelOverlayKind, readonly string[]> = {
  elevation: ELEVATION_STOPS,
  temp: TEMP_STOPS,
  precip: PRECIP_STOPS,
}

type Props = {
  timeline: ReelTimeline
  layers: ReelLayerOptions
  /** Start recording as soon as frames are ready (pipeline automation). */
  autoRecord?: boolean
  /** Append the Play the Daily Game promo after the final year hold. */
  includeEndCard?: boolean
  onExported?: (blob: Blob, filename: string) => void | boolean | Promise<void | boolean>
  /** Controls that sit on the country map box (heat picker). */
  mapHud?: ReactNode
}

function preferredMime(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type
  }
  return 'video/webm'
}

function drawBackdrop(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = PAPER
  ctx.fillRect(0, 0, REEL_W, REEL_H)
  // Soft paper wash so the map board reads as one stage (same mist as the site).
  const g = ctx.createLinearGradient(0, 0, 0, REEL_H)
  g.addColorStop(0, MIST)
  g.addColorStop(0.35, PAPER)
  g.addColorStop(1, MIST)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, REEL_W, REEL_H)
}

/** Short reel legend labels. */
const COM_LEGEND: Record<MetricId, string> = {
  population: 'Population geocenter',
  forest: 'Forest geocenter',
  lights: 'Lights geocenter',
  cows: 'Cows geocenter',
  capital: 'Capital',
}

function driftLine(fromYear: number, driftKm: number, heading: string): string {
  if (driftKm < 1) return `Held within 1 km since ${fromYear}`
  if (driftKm < 8) return `Moved ${heading} since ${fromYear}`
  return `Moved ${formatKm(driftKm)} ${heading} since ${fromYear}`
}

function overlayValueAt(overlay: ReelOverlay | null | undefined, year: number): number | null {
  if (!overlay) return null
  const series = overlay.popMeans ?? []
  if (series.length) {
    const exact = series.find((p) => p.year === year)
    if (exact) return exact.value
    let best = series[0]
    for (const point of series) {
      if (Math.abs(point.year - year) < Math.abs(best.year - year)) best = point
    }
    return best.value
  }
  return overlay.areaMean ?? null
}

function formatOverlayValue(kind: ReelOverlayKind, value: number): string {
  if (kind === 'elevation') return `${Math.round(value)} m`
  if (kind === 'temp') return `${value.toFixed(1)} °C`
  return `${Math.round(value).toLocaleString('en-US')} mm`
}

function overlayChangeLine(kind: ReelOverlayKind, fromYear: number, fromValue: number, value: number): string {
  const delta = value - fromValue
  if (kind === 'elevation') {
    if (Math.abs(delta) < 1) return `Where people live, since ${fromYear}`
    const dir = delta > 0 ? 'higher' : 'lower'
    return `${Math.abs(Math.round(delta))} m ${dir} than in ${fromYear}`
  }
  if (kind === 'temp') {
    if (Math.abs(delta) < 0.05) return `Where people live, since ${fromYear}`
    const dir = delta > 0 ? 'warmer' : 'cooler'
    return `${Math.abs(delta).toFixed(1)} °C ${dir} than in ${fromYear}`
  }
  if (Math.abs(delta) < 1) return `Where people live, since ${fromYear}`
  const dir = delta > 0 ? 'wetter' : 'drier'
  return `${Math.abs(Math.round(delta)).toLocaleString('en-US')} mm ${dir} than in ${fromYear}`
}

function drawChrome(
  ctx: CanvasRenderingContext2D,
  opts: {
    year: number
    fromYear: number
    toYear: number
    subject: string
    name: string
    population: number
    driftKm: number
    heading: string
    heatStops: readonly string[]
    heatLow: string
    heatHigh: string
    legend: { id: MetricId; icon: HTMLImageElement | null }[]
    overlayKind?: ReelOverlayKind | null
    overlayValue?: number | null
    overlayFromValue?: number | null
  },
) {
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '600 72px Fraunces, "Times New Roman", serif'
  const left = 'Countries'
  const right = 'CoM'
  const gap = ctx.measureText('-').width
  const leftW = ctx.measureText(left).width
  const rightW = ctx.measureText(right).width
  const totalW = leftW + gap + rightW
  const x0 = REEL_W / 2 - totalW / 2
  ctx.fillStyle = INK
  ctx.textAlign = 'left'
  ctx.fillText(left, x0, REEL_WORDMARK_Y)
  ctx.fillStyle = COM
  ctx.fillText('-', x0 + leftW, REEL_WORDMARK_Y)
  ctx.fillStyle = INK
  ctx.fillText(right, x0 + leftW + gap, REEL_WORDMARK_Y)
  ctx.textAlign = 'center'

  drawReelTitle(ctx, reelSubjectTitle(opts.name, opts.subject, opts.fromYear, opts.toYear))

  ctx.fillStyle = COM
  ctx.font = '650 110px Fraunces, "Times New Roman", serif'
  ctx.fillText(String(opts.year), REEL_W / 2, REEL_YEAR_Y)

  const bandTop = MAP_Y + MAP_H
  const cx = REEL_W / 2
  let y = bandTop + 96

  const overlayKind = opts.overlayKind
  const overlayValue = opts.overlayValue
  if (overlayKind && overlayValue != null) {
    ctx.font = '650 76px Fraunces, "Times New Roman", serif'
    ctx.fillStyle = COM
    ctx.fillText(formatOverlayValue(overlayKind, overlayValue), cx, y)
    y += 50
    ctx.font = '500 30px Figtree, "Segoe UI", sans-serif'
    ctx.fillStyle = '#555'
    ctx.fillText(
      overlayChangeLine(overlayKind, opts.fromYear, opts.overlayFromValue ?? overlayValue, overlayValue),
      cx,
      y,
    )
    y += 44
    ctx.font = '600 30px Figtree, "Segoe UI", sans-serif'
    ctx.fillStyle = INK
    ctx.fillText('Where people live, on average', cx, y)
  } else {
    ctx.font = '650 76px Fraunces, "Times New Roman", serif'
    ctx.fillStyle = COM
    ctx.fillText(opts.driftKm < 1 ? '< 1 km' : formatKm(opts.driftKm), cx, y)
    y += 50
    ctx.font = '500 30px Figtree, "Segoe UI", sans-serif'
    ctx.fillStyle = '#555'
    ctx.fillText(driftLine(opts.fromYear, opts.driftKm, opts.heading), cx, y)
    y += 44
    ctx.font = '600 30px Figtree, "Segoe UI", sans-serif'
    ctx.fillStyle = INK
    ctx.fillText(`${formatCompact(opts.population)} people`, cx, y)
  }

  const singleLegend = opts.legend.length === 1
  const largeHeat = opts.legend.length <= 2
  y += opts.legend.length > 2 ? 40 : opts.legend.length === 0 ? 146 : 90
  drawHeatLegend(ctx, cx, y, opts.heatStops, opts.heatLow, opts.heatHigh, largeHeat)

  const items = opts.legend
  if (items.length) {
    const step = items.length > 2 ? 42 : 50
    y += items.length > 2 ? 64 : singleLegend ? 86 : 72
    items.forEach((it, i) => {
      drawLegendLine(ctx, cx, y + i * step, it.icon, COM_LEGEND[it.id], singleLegend)
    })
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '500 28px Figtree, "Segoe UI", sans-serif'
  ctx.fillStyle = '#555'
  ctx.fillText('Credit: https://countries-com.com', cx, REEL_CREDIT_Y)
}

function drawBoardSummary(
  ctx: CanvasRenderingContext2D,
  driftKm: number,
  population: number,
  overlay?: { label: string; value: string } | null,
  showDrift = true,
) {
  const rows = overlay
    ? [
        { k: overlay.label, v: overlay.value },
        ...(showDrift
          ? [{ k: 'Drift', v: driftKm < 1 ? '< 1 km' : formatKm(driftKm) }]
          : [{ k: 'People', v: formatCompact(population) }]),
      ]
    : [
        { k: 'Drift', v: driftKm < 1 ? '< 1 km' : formatKm(driftKm) },
        { k: 'People', v: formatCompact(population) },
      ]
  ctx.font = '600 22px Figtree, "Segoe UI", sans-serif'
  const keyW = Math.max(...rows.map((r) => ctx.measureText(r.k).width))
  ctx.font = '600 22px Figtree, "Segoe UI", sans-serif'
  const valW = Math.max(...rows.map((r) => ctx.measureText(r.v).width))
  const padX = 16
  const padY = 12
  const gap = 16
  const lineH = 28
  const w = padX * 2 + keyW + gap + valW
  const h = padY * 2 + rows.length * lineH - 4
  const x = MAP_X + 18
  const y = MAP_Y + MAP_H - 18 - h

  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3)

  rows.forEach((r, i) => {
    const ty = y + padY + 18 + i * lineH
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.font = '500 22px Figtree, "Segoe UI", sans-serif'
    ctx.fillStyle = '#555'
    ctx.fillText(r.k, x + padX, ty)
    ctx.textAlign = 'right'
    ctx.font = '650 22px Figtree, "Segoe UI", sans-serif'
    ctx.fillStyle = INK
    ctx.fillText(r.v, x + w - padX, ty)
  })
}

function drawHeatLegend(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  stops: readonly string[],
  low: string,
  high: string,
  large = false,
) {
  const barW = large ? 420 : 320
  const barH = large ? 28 : 20
  ctx.font = large ? '600 44px Figtree, "Segoe UI", sans-serif' : '600 36px Figtree, "Segoe UI", sans-serif'
  const lowW = ctx.measureText(low).width
  const highW = ctx.measureText(high).width
  const gap = 16
  const total = lowW + gap + barW + gap + highW
  let x = cx - total / 2
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#555'
  ctx.fillText(low, x, y)
  x += lowW + gap
  const grad = ctx.createLinearGradient(x, 0, x + barW, 0)
  stops.forEach((c, i) => grad.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), c))
  ctx.fillStyle = grad
  ctx.fillRect(x, y - barH / 2, barW, barH)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2
  ctx.strokeRect(x + 1, y - barH / 2 + 1, barW - 2, barH - 2)
  x += barW + gap
  ctx.fillStyle = '#555'
  ctx.fillText(high, x, y)
}

/** Standard legend row: [circle] Label. */
function drawLegendLine(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  icon: HTMLImageElement | null,
  title: string,
  large = false,
) {
  const badgeR = large ? 32 : 22
  const iconGap = large ? 18 : 16
  const font = large ? '600 44px Figtree, "Segoe UI", sans-serif' : '600 32px Figtree, "Segoe UI", sans-serif'
  ctx.font = font
  const titleW = ctx.measureText(title).width
  const total = badgeR * 2 + iconGap + titleW
  const x0 = cx - total / 2

  drawMetricBadge(ctx, x0 + badgeR, y, badgeR, icon)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = font
  ctx.fillStyle = INK
  ctx.fillText(title, x0 + badgeR * 2 + iconGap, y)
}

function withMapSpace(ctx: CanvasRenderingContext2D, fn: () => void) {
  ctx.save()
  ctx.translate(MAP_X, MAP_Y)
  ctx.scale(MAP_SCALE_X, MAP_SCALE_Y)
  fn()
  ctx.restore()
}

function drawSigmaRings(
  ctx: CanvasRenderingContext2D,
  map: MapProjection,
  com: LatLon,
  sigmaKm: number,
  landPath: Path2D | null,
) {
  if (!sigmaKm || sigmaKm <= 0) return
  const rings = [1, 2, 3].map((n) => map.circle(com, n * sigmaKm))
  const ringPaths = rings.map((d) => (d ? new Path2D(d) : null))
  const dashes: number[][] = [[], [5, 4], [1.5, 4]]
  withMapSpace(ctx, () => {
    // Keep rings inside the map board border.
    const inset = 3 / MAP_SCALE_X
    ctx.beginPath()
    ctx.rect(inset, inset, PROJ_W - inset * 2, PROJ_H - inset * 2)
    ctx.clip()

    ringPaths.forEach((p, i) => {
      if (!p) return
      ctx.setLineDash(dashes[i].map((n) => n / MAP_SCALE_X))
      ctx.lineWidth = 1.25 / MAP_SCALE_X
      ctx.strokeStyle = '#000'
      ctx.stroke(p)
    })
    if (landPath) {
      ctx.save()
      ctx.clip(landPath)
      ringPaths.forEach((p, i) => {
        if (!p) return
        ctx.setLineDash(dashes[i].map((n) => n / MAP_SCALE_X))
        ctx.lineWidth = 1.25 / MAP_SCALE_X
        ctx.strokeStyle = '#fff'
        ctx.stroke(p)
      })
      ctx.restore()
    }
    ctx.setLineDash([])
  })
}

function strokePath(
  ctx: CanvasRenderingContext2D,
  path: Path2D | null,
  style: { stroke?: string; fill?: string; lineWidth?: number; alpha?: number },
) {
  if (!path) return
  withMapSpace(ctx, () => {
    ctx.globalAlpha = style.alpha ?? 1
    if (style.fill) {
      ctx.fillStyle = style.fill
      ctx.fill(path)
    }
    if (style.stroke) {
      ctx.strokeStyle = style.stroke
      ctx.lineWidth = (style.lineWidth ?? 2.25) / MAP_SCALE_X
      ctx.lineJoin = 'round'
      ctx.stroke(path)
    }
  })
}

/** Draw heat clipped to land — same as TerritoryMap's clipPath (avoids the full bbox wash). */
function drawClippedHeat(
  ctx: CanvasRenderingContext2D,
  path: Path2D | null,
  heat: HTMLCanvasElement | null,
  alpha: number,
) {
  if (!heat || !path || alpha <= 0) return
  withMapSpace(ctx, () => {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.clip(path)
    ctx.drawImage(heat, 0, 0, PROJ_W, PROJ_H)
    ctx.restore()
  })
}

function hexAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.replace('#', ''), 16)
  if (Number.isNaN(n)) return hex
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function drawTrail(
  ctx: CanvasRenderingContext2D,
  map: MapProjection,
  points: { lat: number; lon: number }[],
  head: { lat: number; lon: number },
  icon: HTMLImageElement | null,
  color: string = COM,
) {
  const xy = [...points, head].map((p) => map.toXY(p))
  withMapSpace(ctx, () => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    if (xy.length > 1) {
      ctx.beginPath()
      ctx.moveTo(xy[0].x, xy[0].y)
      for (let i = 1; i < xy.length; i++) ctx.lineTo(xy[i].x, xy[i].y)
      ctx.strokeStyle = hexAlpha(color, 0.28)
      ctx.lineWidth = 8 / MAP_SCALE_X
      ctx.stroke()
      ctx.strokeStyle = color
      ctx.lineWidth = 3 / MAP_SCALE_X
      ctx.stroke()
    }

    for (let i = 0; i < xy.length - 1; i++) {
      const p = xy[i]
      ctx.beginPath()
      ctx.arc(p.x, p.y, 3.5 / MAP_SCALE_X, 0, Math.PI * 2)
      ctx.fillStyle = color
      ctx.fill()
      ctx.lineWidth = 1.25 / MAP_SCALE_X
      ctx.strokeStyle = '#fff'
      ctx.stroke()
    }

    const tip = xy[xy.length - 1]
    drawMetricBadge(ctx, tip.x, tip.y, 12 / MAP_SCALE_X, icon)
  })
}

function contentDurationMs(frameCount: number, stepMs: number): number {
  return reelContentDurationMs(frameCount, stepMs, OUTRO_MS)
}

type Clock = {
  fromIdx: number
  toIdx: number
  t: number
  opening: boolean
  year: number
  name: string
  population: number
  com: LatLon
  sigmaKm: number
  driftKm: number
  heading: string
  fromYear: number
}

function clockAt(frames: PreparedFrame[], elapsed: number, stepMs: number): Clock {
  const n = frames.length
  if (n === 0) {
    return {
      fromIdx: 0,
      toIdx: 0,
      t: 0,
      opening: true,
      year: 0,
      name: '',
      population: 0,
      com: { lat: 0, lon: 0 },
      sigmaKm: 0,
      driftKm: 0,
      heading: 'north',
      fromYear: 0,
    }
  }
  const span = reelSpanAt(n, elapsed, stepMs)
  const a = frames[span.from].frame
  const b = frames[span.to].frame
  const t = span.from === span.to ? 0 : span.t
  const com = t === 0 ? a.trueCom : lerpLatLon(a.trueCom, b.trueCom, t)
  const origin = frames[0].frame.trueCom
  const driftKm = haversineKm(origin, com)
  return {
    fromIdx: span.from,
    toIdx: span.to,
    t,
    opening: span.opening,
    year: span.opening || t === 0 ? a.year : b.year,
    name: t < 0.5 ? a.name : b.name,
    population: lerp(a.population, b.population, t),
    com,
    sigmaKm: lerp(a.sigmaKm, b.sigmaKm, t),
    driftKm,
    heading: compassFromTo(origin, com),
    fromYear: frames[0].frame.year,
  }
}

export function ReelPlayer({
  timeline,
  layers,
  autoRecord = false,
  includeEndCard = true,
  onExported,
  mapHud,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrubInputRef = useRef<HTMLInputElement>(null)
  const preparedRef = useRef<PreparedFrame[]>([])
  const mapRef = useRef<MapProjection | null>(null)
  const iconsRef = useRef<Partial<Record<MetricId, HTMLImageElement>>>({})
  const layersRef = useRef(layers)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(true)
  const [recording, setRecording] = useState(false)
  const [status, setStatus] = useState('Preparing frames…')
  /** Scrub state only for user drag / restart — playback updates the input via ref. */
  const [scrub, setScrub] = useState(0)
  const elapsedRef = useRef(0)
  const lastTsRef = useRef<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const autoStarted = useRef(false)

  const stepMs = useMemo(() => reelStepMs(timeline.fromYear), [timeline.fromYear])
  const contentDuration = useMemo(
    () => contentDurationMs(timeline.frames.length, stepMs),
    [timeline.frames.length, stepMs],
  )
  const duration = useMemo(
    () => contentDuration + (includeEndCard ? END_CARD_MS : 0),
    [contentDuration, includeEndCard],
  )
  const heatMetric = layers?.heatMetric ?? 'population'
  const heatStops = METRICS[heatMetric].heatStops
  const heatKey = `${heatMetric}:${layers?.heatDensity?.length ?? 0}`
  const overlayWashKey = `${layers?.overlayKind ?? ''}:${layers?.overlay?.density.length ?? 0}:${layers?.overlay?.min ?? ''}:${layers?.overlay?.max ?? ''}`
  const overlayKey = (layers?.overlays ?? [])
    .map((o) => `${o.id}:${o.density?.length ?? 0}`)
    .join('|')
  const visibleOverlayKey = (layers?.visibleComs ?? [])
    .filter((m) => m !== 'population')
    .sort()
    .join(',')
  const computedOverlaysRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    layersRef.current = layers
  }, [layers])

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setStatus('Preparing frames…')
    preparedRef.current = []
    computedOverlaysRef.current = new Set()
    mapRef.current = null
    elapsedRef.current = 0
    setScrub(0)
    if (scrubInputRef.current) scrubInputRef.current.value = '0'

    const collection = {
      type: 'FeatureCollection' as const,
      features: timeline.frames.map((f) => f.shape),
    }
    const map = createMapProjection(collection, PROJ_W, PROJ_H, 28)
    mapRef.current = map

    ;(async () => {
      const iconEntries = await Promise.all(
        METRIC_ORDER.map(async (id) => [id, await metricIconImage(id)] as const),
      )
      if (cancelled) return
      iconsRef.current = Object.fromEntries(iconEntries)

      const renderHeat = createHeatmapRenderer(map, 1)
      const density = layersRef.current?.heatDensity
      const staticHeat =
        heatMetric !== 'population' && density?.length ? renderHeat(density, heatStops) : null
      const overlay = layersRef.current?.overlay
      const overlayKind = layersRef.current?.overlayKind
      const overlayHeat =
        overlayKind && overlay?.density.length
          ? renderHeat(overlay.density, OVERLAY_STOPS[overlayKind])
          : null

      const heatByKey = new Map<string, HTMLCanvasElement | null>()
      const prepared: PreparedFrame[] = []
      for (let i = 0; i < timeline.frames.length; i++) {
        if (cancelled) return
        const frame = timeline.frames[i]
        setStatus(`Rendering heat map ${i + 1}/${timeline.frames.length}…`)
        if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0))
        let heat = staticHeat
        if (heatMetric === 'population') {
          if (!frame.density.length) {
            heat = null
          } else {
            const first = frame.density[0]
            const dKey = `${frame.population}:${frame.density.length}:${first.width}x${first.height}:${first.values.slice(0, 24)}:${first.values.slice(-24)}`
            if (heatByKey.has(dKey)) {
              heat = heatByKey.get(dKey) ?? null
            } else {
              heat = renderHeat(frame.density, heatStops)
              heatByKey.set(dKey, heat)
            }
          }
        }
        const path = map.pathFor(frame.shape)
        prepared.push({
          frame,
          heat,
          overlayHeat,
          path,
          path2d: path ? new Path2D(path) : null,
          overlayComs: {},
        })
      }
      if (cancelled) return
      preparedRef.current = prepared
      setReady(true)
      setStatus('Ready')
      setPlaying(true)
    })()

    return () => {
      cancelled = true
    }
  }, [timeline, heatKey, heatStops, heatMetric, overlayWashKey])

  // Compute historical-border-clipped overlay CoMs only for toggled-on overlays,
  // off the critical render path so initial load stays fast.
  useEffect(() => {
    if (!ready) return
    const live = layersRef.current
    const active = (live?.overlays ?? []).filter(
      (o) =>
        o.id !== 'population' &&
        live.visibleComs.includes(o.id) &&
        !computedOverlaysRef.current.has(`${o.id}:${o.density?.length ?? 0}`),
    )
    if (!active.length) return
    let cancelled = false
    ;(async () => {
      const prepared = preparedRef.current
      for (const overlay of active) {
        if (cancelled) return
        const cacheTag = `${overlay.id}:${overlay.density?.length ?? 0}`
        const byPath = new Map<string, LatLon | null>()
        for (let i = 0; i < prepared.length; i++) {
          if (cancelled) return
          const pf = prepared[i]
          if (!overlay.density?.length) {
            pf.overlayComs[overlay.id] = overlay.trueCom
          } else if (byPath.has(pf.path)) {
            pf.overlayComs[overlay.id] = byPath.get(pf.path) ?? null
          } else {
            await new Promise((r) => setTimeout(r, 0))
            if (cancelled) return
            const com = densityComInShape(overlay.density, pf.frame.shape)
            byPath.set(pf.path, com)
            pf.overlayComs[overlay.id] = com
          }
        }
        computedOverlaysRef.current.add(cacheTag)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [ready, overlayKey, visibleOverlayKey])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !ready) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const paint = (ts: number) => {
      if (lastTsRef.current == null) lastTsRef.current = ts
      const dt = ts - lastTsRef.current
      lastTsRef.current = ts
      if (playing || recording) {
        elapsedRef.current = Math.min(duration, elapsedRef.current + dt)
        if (elapsedRef.current >= duration) {
          if (recording && recorderRef.current?.state === 'recording') {
            recorderRef.current.stop()
          } else if (playing && !recording) {
            elapsedRef.current = 0
          }
        }
        // Avoid setState every frame — that was thrashing React while the canvas painted.
        if (scrubInputRef.current) {
          const span = reelSpanAt(timeline.frames.length, elapsedRef.current, stepMs)
          scrubInputRef.current.value = String(
            elapsedRef.current >= contentDuration
              ? timeline.frames.length
              : span.t >= 1
                ? span.to
                : span.from,
          )
        }
      }

      if (!includeEndCard && elapsedRef.current > contentDuration) {
        elapsedRef.current = contentDuration
      }
      const endCardElapsed = includeEndCard ? elapsedRef.current - contentDuration : 0

      if (endCardElapsed < END_CARD_FADE_MS) {
        const prepared = preparedRef.current
        const map = mapRef.current
        const clock = clockAt(prepared, elapsedRef.current, stepMs)

        drawBackdrop(ctx)

        if (map && prepared.length) {
          const from = prepared[clock.fromIdx]
          const to = prepared[clock.toIdx]
          const sameShape = from.path === to.path
          const land = sameShape || clock.t < 0.5 ? from : to

          // White map board (same as `.map-frame`), then land fill, then clipped heat.
          withMapSpace(ctx, () => {
            ctx.fillStyle = PAPER
            ctx.fillRect(0, 0, PROJ_W, PROJ_H)
            ctx.strokeStyle = INK
            ctx.lineWidth = 3 / MAP_SCALE_X
            ctx.strokeRect(
              1.5 / MAP_SCALE_X,
              1.5 / MAP_SCALE_X,
              PROJ_W - 3 / MAP_SCALE_X,
              PROJ_H - 3 / MAP_SCALE_X,
            )
          })

          strokePath(ctx, land.path2d, { fill: LAND, alpha: 0.35 })
          const heatAlpha = land.overlayHeat ? 0.38 : 1
          if (sameShape) {
            drawClippedHeat(ctx, land.path2d, from.heat, heatAlpha)
            if (clock.t > 0) drawClippedHeat(ctx, land.path2d, to.heat, heatAlpha * clock.t)
          } else {
            drawClippedHeat(ctx, land.path2d, land.heat, heatAlpha)
          }
          if (land.overlayHeat) drawClippedHeat(ctx, land.path2d, land.overlayHeat, 0.78)
          strokePath(ctx, land.path2d, { stroke: INK, lineWidth: 2.25, alpha: 1 })

          const live = layersRef.current
          const showPeople = live.visibleComs.includes('population')
          if (showPeople && clock.sigmaKm) {
            drawSigmaRings(ctx, map, clock.com, clock.sigmaKm, land.path2d)
          }
          if (showPeople) {
            const trail = prepared.slice(0, clock.fromIdx).map((p) => p.frame.trueCom)
            if (clock.t > 0) trail.push(from.frame.trueCom)
            drawTrail(ctx, map, trail, clock.com, iconsRef.current.population ?? null)
          }

          for (const overlay of live.overlays) {
            if (!live.visibleComs.includes(overlay.id) || overlay.id === 'population') continue
            const head = land.overlayComs[overlay.id] ?? overlay.trueCom
            if (!head) continue
            const trail = prepared
              .slice(0, clock.t >= 0.5 ? clock.toIdx : clock.fromIdx)
              .map((p) => p.overlayComs[overlay.id] ?? overlay.trueCom)
              .filter((p): p is LatLon => Boolean(p))
            drawTrail(ctx, map, trail, head, iconsRef.current[overlay.id] ?? null, overlay.comColor)
          }

          const washNow = live.overlay
          const washKindNow = live.overlayKind
          const overlayFrom = washKindNow ? overlayValueAt(washNow, from.frame.year) : null
          const overlayTo = washKindNow ? overlayValueAt(washNow, to.frame.year) : null
          const overlayNow =
            overlayFrom != null && overlayTo != null ? lerp(overlayFrom, overlayTo, clock.t) : (overlayTo ?? overlayFrom)
          if (washKindNow && overlayNow != null) {
            drawBoardSummary(
              ctx,
              clock.driftKm,
              clock.population,
              { label: washNow?.label ?? 'Overlay', value: formatOverlayValue(washKindNow, overlayNow) },
              showPeople,
            )
          } else if (showPeople) {
            drawBoardSummary(ctx, clock.driftKm, clock.population)
          }
        }

        const live = layersRef.current
        const legend = METRIC_ORDER.filter((id) => live.visibleComs.includes(id)).map((id) => ({
          id,
          icon: iconsRef.current[id] ?? null,
        }))

        const heatDef = METRICS[live.heatMetric] ?? METRICS.population
        const wash = live.overlay
        const washKind = live.overlayKind
        const overlayFromValue = washKind ? overlayValueAt(wash, clock.fromYear) : null
        const preparedNow = preparedRef.current
        const fromOverlay = washKind && preparedNow.length ? overlayValueAt(wash, preparedNow[clock.fromIdx].frame.year) : null
        const toOverlay = washKind && preparedNow.length ? overlayValueAt(wash, preparedNow[clock.toIdx].frame.year) : null
        const overlayValue =
          fromOverlay != null && toOverlay != null ? lerp(fromOverlay, toOverlay, clock.opening ? 0 : clock.t) : (toOverlay ?? fromOverlay ?? overlayFromValue)
        drawChrome(ctx, {
          year: clock.year,
          fromYear: timeline.fromYear,
          toYear: timeline.toYear,
          subject: reelHeatSubject(live.heatMetric, washKind),
          name: clock.name,
          population: clock.population,
          driftKm: clock.driftKm,
          heading: clock.heading,
          heatStops: washKind ? OVERLAY_STOPS[washKind] : (METRICS[live.heatMetric]?.heatStops ?? heatStops),
          heatLow: wash ? `${wash.min} ${wash.unit}` : heatDef.heatLow,
          heatHigh: wash ? `${wash.max} ${wash.unit}` : heatDef.heatHigh,
          legend,
          overlayKind: washKind,
          overlayValue,
          overlayFromValue,
        })
      }

      if (endCardElapsed > 0) {
        drawEndCard(ctx, {
          width: REEL_W,
          height: REEL_H,
          elapsedMs: endCardElapsed,
          popIcon: iconsRef.current.population ?? null,
        })
      }

      raf = requestAnimationFrame(paint)
    }

    raf = requestAnimationFrame(paint)
    return () => {
      cancelAnimationFrame(raf)
      lastTsRef.current = null
    }
  }, [ready, playing, recording, contentDuration, duration, stepMs, includeEndCard, timeline.frames.length, timeline.fromYear, timeline.toYear])

  async function startRecording() {
    const canvas = canvasRef.current
    if (!canvas || recording) return
    const stream = canvas.captureStream(FPS)
    const mime = preferredMime()
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 })
    chunksRef.current = []
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunksRef.current.push(e.data)
    }
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mime.split(';')[0] })
      const overlayKind = layersRef.current?.overlayKind
      const filename = overlayKind
        ? `${timeline.id}-${overlayKind}-${timeline.fromYear}-${timeline.toYear}.webm`
        : `${timeline.id}-${timeline.fromYear}-${timeline.toYear}.webm`
      setRecording(false)
      setPlaying(false)
      setStatus(`Exported ${filename}`)
      void (async () => {
        const handled = await onExported?.(blob, filename)
        if (handled) {
          setStatus(`Saved ${filename}`)
          return
        }
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        a.click()
        URL.revokeObjectURL(url)
      })()
    }
    recorderRef.current = recorder
    elapsedRef.current = 0
    setScrub(0)
    if (scrubInputRef.current) scrubInputRef.current.value = '0'
    setRecording(true)
    setPlaying(true)
    setStatus('Recording…')
    recorder.start(200)
  }

  useEffect(() => {
    if (includeEndCard) return
    const last = Math.max(0, timeline.frames.length - 1)
    setScrub((value) => (value > last ? last : value))
    if (scrubInputRef.current && Number(scrubInputRef.current.value) > last) {
      scrubInputRef.current.value = String(last)
    }
  }, [includeEndCard, timeline.frames.length])

  useEffect(() => {
    if (!ready || !autoRecord || autoStarted.current) return
    autoStarted.current = true
    const t = window.setTimeout(() => {
      void startRecording()
    }, 400)
    return () => window.clearTimeout(t)
  }, [ready, autoRecord])

  return (
    <div className="reel-player">
      <div
        className="reel-stage"
        style={{
          ['--reel-map-x' as string]: `${(MAP_X / REEL_W) * 100}%`,
          ['--reel-map-y' as string]: `${(MAP_Y / REEL_H) * 100}%`,
          ['--reel-map-w' as string]: `${(MAP_W / REEL_W) * 100}%`,
          ['--reel-map-h' as string]: `${(MAP_H / REEL_H) * 100}%`,
        }}
      >
        <canvas ref={canvasRef} className="reel-canvas" width={REEL_W} height={REEL_H} />
        {mapHud && <div className="reel-map-hud">{mapHud}</div>}
      </div>
      <div className="reel-controls">
        <p className="reel-status" aria-live="polite">
          {status}
        </p>
        <div className="reel-actions">
          <button
            type="button"
            className="btn reel-btn-play"
            disabled={!ready || recording}
            onClick={() => {
              if (elapsedRef.current >= duration) elapsedRef.current = 0
              setPlaying((p) => !p)
            }}
          >
            {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            className="btn reel-btn-record"
            disabled={!ready || recording}
            onClick={() => void startRecording()}
          >
            <Circle aria-hidden="true" />
            {recording ? 'Recording…' : 'Record Short'}
          </button>
          <button
            type="button"
            className="btn reel-btn-restart"
            disabled={!ready || recording}
            onClick={() => {
              elapsedRef.current = 0
              setScrub(0)
              if (scrubInputRef.current) scrubInputRef.current.value = '0'
              setPlaying(true)
            }}
          >
            <RotateCcw aria-hidden="true" />
            Restart
          </button>
        </div>
        <label className="reel-scrub">
          <span className="visually-hidden">Scrub</span>
          <input
            ref={scrubInputRef}
            type="range"
            min={0}
            max={includeEndCard ? timeline.frames.length : Math.max(0, timeline.frames.length - 1)}
            step={1}
            defaultValue={scrub}
            disabled={!ready || recording}
            onChange={(e) => {
              const idx = Number(e.target.value)
              elapsedRef.current =
                includeEndCard && idx >= timeline.frames.length
                  ? contentDuration + Math.round(END_CARD_MS * 0.72)
                  : reelElapsedForFrame(idx, stepMs)
              setScrub(idx)
              setPlaying(false)
            }}
          />
        </label>
      </div>
    </div>
  )
}
