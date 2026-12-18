import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { DensityGrid, LatLon, MetricId, ReelFrame, ReelTimeline } from '../api'
import { createMapProjection, densityComInShape, formatKm, formatLatLon, type MapProjection } from '../geo'
import { createHeatmapRenderer } from '../heatmap'
import { METRIC_ORDER, METRICS } from '../metrics'
import { drawMetricBadge, metricIconImage, type ReelOverlayCom } from '../reelIcons'

/** Match site tokens: people heat, orange CoM, black land stroke. */
const LAND = '#1d5fd1'
const COM = '#ff4d1a'
const INK = '#000000'
const PAPER = '#ffffff'
const MIST = '#f2f2f2'

/** Export / record resolution (9:16 Shorts). */
export const REEL_W = 1080
export const REEL_H = 1920

/** On-screen map box inside the 9:16 frame. */
const MAP_W = 920
const MAP_H = 920
const MAP_X = (REEL_W - MAP_W) / 2
const MAP_Y = 390
/** Heat/path projection size (scaled up when painting — full 960² is too slow). */
const PROJ_W = 480
const PROJ_H = 480
const MAP_SCALE_X = MAP_W / PROJ_W
const MAP_SCALE_Y = MAP_H / PROJ_H

/** Discrete playback: crisp snap per snapshot, slightly longer hold on the final year. */
const STEP_MS = 750
const OUTRO_MS = 1200
const FPS = 30

type PreparedFrame = {
  frame: ReelFrame
  heat: HTMLCanvasElement | null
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
}

type Props = {
  timeline: ReelTimeline
  layers: ReelLayerOptions
  /** Start recording as soon as frames are ready (pipeline automation). */
  autoRecord?: boolean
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
}

function drawChrome(
  ctx: CanvasRenderingContext2D,
  opts: {
    year: number
    name: string
    com: LatLon
    sigmaKm: number
    heatStops: readonly string[]
    heatLow: string
    heatHigh: string
    legend: { id: MetricId; icon: HTMLImageElement | null }[]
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
  ctx.fillText(left, x0, 100)
  ctx.fillStyle = COM
  ctx.fillText('-', x0 + leftW, 100)
  ctx.fillStyle = INK
  ctx.fillText(right, x0 + leftW + gap, 100)
  ctx.textAlign = 'center'

  ctx.fillStyle = COM
  ctx.font = '650 110px Fraunces, "Times New Roman", serif'
  ctx.fillText(String(opts.year), REEL_W / 2, 250)

  ctx.fillStyle = INK
  ctx.font = '600 52px Fraunces, "Times New Roman", serif'
  ctx.fillText(opts.name, REEL_W / 2, 318)

  const bandTop = MAP_Y + MAP_H
  const cx = REEL_W / 2
  let y = bandTop + 88

  ctx.font = '650 44px Figtree, "Segoe UI", sans-serif'
  ctx.fillStyle = INK
  ctx.fillText(formatLatLon(opts.com, true), cx, y)

  y += 48
  ctx.font = '500 28px Figtree, "Segoe UI", sans-serif'
  ctx.fillStyle = '#555'
  ctx.fillText(`Ring spacing  ${formatKm(opts.sigmaKm)}`, cx, y)

  y += 56
  drawHeatLegend(ctx, cx, y, opts.heatStops, opts.heatLow, opts.heatHigh)

  const items = opts.legend
  if (items.length) {
    y += 70
    items.forEach((it, i) => {
      drawLegendLine(ctx, cx, y + i * 58, it.icon, COM_LEGEND[it.id])
    })
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '500 28px Figtree, "Segoe UI", sans-serif'
  ctx.fillStyle = '#555'
  ctx.fillText('Credit: https://countries-com.com', cx, REEL_H - 68)
}

function drawBoardSummary(ctx: CanvasRenderingContext2D, com: LatLon, sigmaKm: number) {
  const rows = [
    { k: 'True CoM', v: formatLatLon(com, true) },
    { k: 'Ring spacing', v: formatKm(sigmaKm) },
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
) {
  const barW = 280
  const barH = 14
  ctx.font = '500 24px Figtree, "Segoe UI", sans-serif'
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
) {
  const badgeR = 22
  const iconGap = 16
  ctx.font = '600 32px Figtree, "Segoe UI", sans-serif'
  const titleW = ctx.measureText(title).width
  const total = badgeR * 2 + iconGap + titleW
  const x0 = cx - total / 2

  drawMetricBadge(ctx, x0 + badgeR, y, badgeR, icon)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.font = '600 32px Figtree, "Segoe UI", sans-serif'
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

function totalDurationMs(frameCount: number): number {
  if (frameCount <= 0) return OUTRO_MS
  return (frameCount - 1) * STEP_MS + OUTRO_MS
}

function frameIndexAt(frameCount: number, elapsed: number): number {
  if (frameCount <= 1) return 0
  return Math.min(frameCount - 1, Math.max(0, Math.floor(elapsed / STEP_MS)))
}

type Clock = {
  idx: number
  year: number
  name: string
  population: number
  com: { lat: number; lon: number }
  sigmaKm: number
}

function clockAt(frames: PreparedFrame[], elapsed: number): Clock {
  const n = frames.length
  if (n === 0) {
    return { idx: 0, year: 0, name: '', population: 0, com: { lat: 0, lon: 0 }, sigmaKm: 0 }
  }
  const idx = frameIndexAt(n, elapsed)
  const f = frames[idx].frame
  return {
    idx,
    year: f.year,
    name: f.name,
    population: f.population,
    com: f.trueCom,
    sigmaKm: f.sigmaKm,
  }
}

export function ReelPlayer({ timeline, layers, autoRecord = false, onExported, mapHud }: Props) {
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

  const duration = useMemo(() => totalDurationMs(timeline.frames.length), [timeline.frames.length])
  const heatMetric = layers?.heatMetric ?? 'population'
  const heatStops = METRICS[heatMetric].heatStops
  const heatKey = `${heatMetric}:${layers?.heatDensity?.length ?? 0}`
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
  }, [timeline, heatKey, heatStops, heatMetric])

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
          scrubInputRef.current.value = String(frameIndexAt(timeline.frames.length, elapsedRef.current))
        }
      }

      const prepared = preparedRef.current
      const map = mapRef.current
      const clock = clockAt(prepared, elapsedRef.current)

      drawBackdrop(ctx)

      if (map && prepared.length) {
        const cur = prepared[clock.idx]

        // White map board (same as `.map-frame`), then land fill, then clipped heat.
        withMapSpace(ctx, () => {
          ctx.fillStyle = PAPER
          ctx.fillRect(0, 0, PROJ_W, PROJ_H)
          ctx.strokeStyle = INK
          ctx.lineWidth = 3 / MAP_SCALE_X
          ctx.strokeRect(1.5 / MAP_SCALE_X, 1.5 / MAP_SCALE_X, PROJ_W - 3 / MAP_SCALE_X, PROJ_H - 3 / MAP_SCALE_X)
        })

        strokePath(ctx, cur.path2d, { fill: LAND, alpha: 0.35 })
        drawClippedHeat(ctx, cur.path2d, cur.heat, 1)
        strokePath(ctx, cur.path2d, { stroke: INK, lineWidth: 2.25, alpha: 1 })

        const live = layersRef.current
        const showPeople = live.visibleComs.includes('population')
        if (showPeople && clock.sigmaKm) {
          drawSigmaRings(ctx, map, clock.com, clock.sigmaKm, cur.path2d)
        }
        if (showPeople) {
          const trail = prepared.slice(0, clock.idx).map((p) => p.frame.trueCom)
          drawTrail(ctx, map, trail, clock.com, iconsRef.current.population ?? null)
        }

        for (const overlay of live.overlays) {
          if (!live.visibleComs.includes(overlay.id) || overlay.id === 'population') continue
          const head = cur.overlayComs[overlay.id] ?? overlay.trueCom
          if (!head) continue
          const trail = prepared
            .slice(0, clock.idx)
            .map((p) => p.overlayComs[overlay.id] ?? overlay.trueCom)
            .filter((p): p is LatLon => Boolean(p))
          drawTrail(ctx, map, trail, head, iconsRef.current[overlay.id] ?? null, overlay.comColor)
        }

        if (showPeople) drawBoardSummary(ctx, clock.com, clock.sigmaKm)
      }

      const live = layersRef.current
      const legend = METRIC_ORDER.filter((id) => live.visibleComs.includes(id)).map((id) => ({
        id,
        icon: iconsRef.current[id] ?? null,
      }))

      const heatDef = METRICS[live.heatMetric] ?? METRICS.population
      drawChrome(ctx, {
        year: clock.year,
        name: clock.name,
        com: clock.com,
        sigmaKm: clock.sigmaKm,
        heatStops: METRICS[live.heatMetric]?.heatStops ?? heatStops,
        heatLow: heatDef.heatLow,
        heatHigh: heatDef.heatHigh,
        legend,
      })

      raf = requestAnimationFrame(paint)
    }

    raf = requestAnimationFrame(paint)
    return () => {
      cancelAnimationFrame(raf)
      lastTsRef.current = null
    }
  }, [ready, playing, recording, duration, timeline.fromYear, timeline.toYear])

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
      const filename = `${timeline.id}-${timeline.fromYear}-${timeline.toYear}.webm`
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
            className="btn btn-primary"
            disabled={!ready || recording}
            onClick={() => {
              if (elapsedRef.current >= duration) elapsedRef.current = 0
              setPlaying((p) => !p)
            }}
          >
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!ready || recording}
            onClick={() => void startRecording()}
          >
            {recording ? 'Recording…' : 'Record Short'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!ready || recording}
            onClick={() => {
              elapsedRef.current = 0
              setScrub(0)
              if (scrubInputRef.current) scrubInputRef.current.value = '0'
              setPlaying(true)
            }}
          >
            Restart
          </button>
        </div>
        <label className="reel-scrub">
          <span className="visually-hidden">Scrub</span>
          <input
            ref={scrubInputRef}
            type="range"
            min={0}
            max={Math.max(0, timeline.frames.length - 1)}
            step={1}
            defaultValue={scrub}
            disabled={!ready || recording}
            onChange={(e) => {
              const idx = Number(e.target.value)
              elapsedRef.current = idx * STEP_MS
              setScrub(idx)
              setPlaying(false)
            }}
          />
        </label>
      </div>
    </div>
  )
}
