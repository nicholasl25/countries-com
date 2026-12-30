import { Circle, Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  ReelChangeFrame,
  ReelChangeTimeline,
  ReelClimateChangeFrame,
  ReelClimateChangeTimeline,
} from '../api'
import { createMapProjection, type MapProjection } from '../geo'
import {
  CHANGE_HEAT_STOPS,
  CHANGE_NEUTRAL,
  createDivergingHeatmapRenderer,
  CARBON_CHANGE_STOPS,
  PRECIP_CHANGE_STOPS,
  TEMP_CHANGE_STOPS,
} from '../heatmap'
import { drawEndCard, END_CARD_FADE_MS, END_CARD_MS } from './reelEndCard'
import { metricIconImage } from './reelIcons'
import {
  formatCompact,
  lerp,
  reelContentDurationMs,
  reelElapsedForFrame,
  reelSpanAt,
} from './reelMotion'
import {
  MAP_H,
  MAP_W,
  MAP_X,
  MAP_Y,
  REEL_CREDIT_Y,
  REEL_H,
  REEL_W,
  REEL_WORDMARK_Y,
  REEL_YEAR_Y,
  drawReelTitle,
  reelStepMs,
  reelSubjectTitle,
} from './ReelPlayer'

const COM = '#ff4d1a'
const INK = '#000000'
const INK_SOFT = '#555555'
const PAPER = '#ffffff'
const MIST = '#f2f2f2'
const GAIN = '#1b7f3a'
const LOSS = '#c62828'
const COOL = '#2171b5'
const WARM = '#c62828'
const DRY = '#8c510a'
const WET = '#2171b5'
const CARBON_LOW = '#238b45'
const CARBON_HIGH = '#d94801'

type ChangeLook = {
  stops: readonly string[]
  lowColor: string
  highColor: string
}

const POP_CHANGE_LOOK: ChangeLook = {
  stops: CHANGE_HEAT_STOPS,
  lowColor: LOSS,
  highColor: GAIN,
}

function changeLook(timeline: AnyChangeTimeline): ChangeLook {
  if (isClimateTimeline(timeline) && timeline.kind === 'temp') {
    return { stops: TEMP_CHANGE_STOPS, lowColor: COOL, highColor: WARM }
  }
  if (isClimateTimeline(timeline) && timeline.kind === 'precip') {
    return { stops: PRECIP_CHANGE_STOPS, lowColor: DRY, highColor: WET }
  }
  if (isClimateTimeline(timeline) && timeline.kind === 'carbon') {
    return { stops: CARBON_CHANGE_STOPS, lowColor: CARBON_LOW, highColor: CARBON_HIGH }
  }
  return POP_CHANGE_LOOK
}

const FONT_BRAND = 'Fraunces, "Times New Roman", serif'
const FONT_BODY = 'Figtree, "Segoe UI", sans-serif'

const PROJ_W = 480
const PROJ_H = 480
const MAP_SCALE_X = MAP_W / PROJ_W
const MAP_SCALE_Y = MAP_H / PROJ_H

const STEP_MS = 1180
const OUTRO_MS = 1400
const FPS = 30

type AnyChangeFrame = ReelChangeFrame | ReelClimateChangeFrame
type AnyChangeTimeline = ReelChangeTimeline | ReelClimateChangeTimeline

type PreparedChangeFrame = {
  frame: AnyChangeFrame
  heat: HTMLCanvasElement | null
  path: string
  path2d: Path2D | null
}

type Props = {
  timeline: AnyChangeTimeline
  autoRecord?: boolean
  includeEndCard?: boolean
  onExported?: (blob: Blob, filename: string) => void | boolean | Promise<void | boolean>
}

function isClimateTimeline(timeline: AnyChangeTimeline): timeline is ReelClimateChangeTimeline {
  return 'kind' in timeline && (timeline.kind === 'temp' || timeline.kind === 'precip' || timeline.kind === 'carbon')
}

function isClimateFrame(frame: AnyChangeFrame): frame is ReelClimateChangeFrame {
  return 'fromMean' in frame
}

function preferredMime(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type
  }
  return 'video/webm'
}

function formatSignedDelta(n: number): string {
  if (n === 0) return '0'
  return `${n > 0 ? '+' : '−'}${formatCompact(n)}`
}

function formatSignedPct(pct: number): string {
  if (Math.abs(pct) < 0.05) return '0.0%'
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%`
}

function formatFlux(value: number): string {
  const abs = Math.abs(value)
  const digits = abs >= 100 ? 0 : 1
  return abs.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

function formatClimateMean(value: number, unit: string): string {
  if (unit === '°C') return `${value.toFixed(1)} °C`
  if (unit === 't/km²') return `${formatFlux(value)} t/km²`
  return `${Math.round(value).toLocaleString('en-US')} mm`
}

function formatClimateDelta(delta: number, unit: string): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : ''
  if (unit === '°C') return `${sign}${Math.abs(delta).toFixed(1)} °C`
  if (unit === 't/km²') return `${sign}${formatFlux(delta)} t/km²`
  return `${sign}${Math.abs(Math.round(delta)).toLocaleString('en-US')} mm`
}

function deltaColor(delta: number, look: ChangeLook = POP_CHANGE_LOOK): string {
  if (delta > 0) return look.highColor
  if (delta < 0) return look.lowColor
  return INK_SOFT
}

function drawBackdrop(ctx: CanvasRenderingContext2D) {
  const g = ctx.createLinearGradient(0, 0, 0, REEL_H)
  g.addColorStop(0, MIST)
  g.addColorStop(0.35, PAPER)
  g.addColorStop(1, MIST)
  ctx.fillStyle = g
  ctx.fillRect(0, 0, REEL_W, REEL_H)
}

function withMapSpace(ctx: CanvasRenderingContext2D, fn: () => void) {
  ctx.save()
  ctx.translate(MAP_X, MAP_Y)
  ctx.scale(MAP_SCALE_X, MAP_SCALE_Y)
  fn()
  ctx.restore()
}

function drawDivergingLegend(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  labels?: { low: string; high: string },
  look: ChangeLook = POP_CHANGE_LOOK,
) {
  const barW = 400
  const barH = 24
  const low = labels?.low ?? 'Decrease'
  const high = labels?.high ?? 'Increase'
  ctx.font = `600 36px ${FONT_BODY}`
  const lowW = ctx.measureText(low).width
  const highW = ctx.measureText(high).width
  const gap = 20
  const total = lowW + gap + barW + gap + highW
  const x0 = cx - total / 2

  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = look.lowColor
  ctx.fillText(low, x0, y)

  const barX = x0 + lowW + gap
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0)
  look.stops.forEach((c, i) => grad.addColorStop(i / (look.stops.length - 1), c))
  ctx.fillStyle = grad
  ctx.fillRect(barX, y - barH / 2, barW, barH)

  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.strokeRect(barX + 1.25, y - barH / 2 + 1.25, barW - 2.5, barH - 2.5)

  // Center zero tick
  const midX = barX + barW / 2
  ctx.beginPath()
  ctx.moveTo(midX, y - barH / 2 - 4)
  ctx.lineTo(midX, y + barH / 2 + 4)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.stroke()

  ctx.textAlign = 'left'
  ctx.fillStyle = look.highColor
  ctx.fillText(high, barX + barW + gap, y)
}

function drawAreaShare(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  grewPct: number,
  shrankPct: number,
  labels?: { grew: string; shrank: string },
  look: ChangeLook = POP_CHANGE_LOOK,
) {
  const sw = 22
  const swGap = 12
  const itemGap = 40
  const grewLabel = labels?.grew ?? `${Math.round(grewPct)}% of area grew`
  const shrankLabel = labels?.shrank ?? `${Math.round(shrankPct)}% shrank`
  ctx.font = `600 34px ${FONT_BODY}`
  const grewW = sw + swGap + ctx.measureText(grewLabel).width
  const shrankW = sw + swGap + ctx.measureText(shrankLabel).width
  const total = grewW + itemGap + shrankW
  let x = cx - total / 2

  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  ctx.fillStyle = look.highColor
  ctx.fillRect(x, y - sw / 2, sw, sw)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2
  ctx.strokeRect(x + 1, y - sw / 2 + 1, sw - 2, sw - 2)
  x += sw + swGap
  ctx.fillStyle = INK
  ctx.fillText(grewLabel, x, y)
  x += ctx.measureText(grewLabel).width + itemGap

  ctx.fillStyle = look.lowColor
  ctx.fillRect(x, y - sw / 2, sw, sw)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2
  ctx.strokeRect(x + 1, y - sw / 2 + 1, sw - 2, sw - 2)
  x += sw + swGap
  ctx.fillStyle = INK
  ctx.fillText(shrankLabel, x, y)
}

function drawBoardSummary(
  ctx: CanvasRenderingContext2D,
  frame: AnyChangeFrame,
  unit?: string,
  look: ChangeLook = POP_CHANGE_LOOK,
) {
  const rows = isClimateFrame(frame)
    ? [
        { k: String(frame.toYear), v: formatClimateMean(frame.toMean, unit ?? ''), color: INK },
        { k: 'Change', v: formatClimateDelta(frame.delta, unit ?? ''), color: deltaColor(frame.delta, look) },
      ]
    : [
        { k: String(frame.toYear), v: formatCompact(frame.toPopulation), color: INK },
        { k: 'Change', v: formatSignedPct(frame.deltaPct), color: deltaColor(frame.delta, look) },
      ]
  ctx.font = `600 22px ${FONT_BODY}`
  const keyW = Math.max(...rows.map((r) => ctx.measureText(r.k).width))
  const valW = Math.max(...rows.map((r) => ctx.measureText(r.v).width))
  const padX = 16
  const padY = 12
  const gap = 18
  const lineH = 28
  const w = padX * 2 + keyW + gap + valW
  const h = padY * 2 + rows.length * lineH - 4
  const x = MAP_X + 18
  const y = MAP_Y + MAP_H - 18 - h

  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)'
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3)

  rows.forEach((r, i) => {
    const ty = y + padY + 14 + i * lineH
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.font = `500 22px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText(r.k, x + padX, ty)
    ctx.textAlign = 'right'
    ctx.font = `650 22px ${FONT_BODY}`
    ctx.fillStyle = r.color
    ctx.fillText(r.v, x + w - padX, ty)
  })
}

function blendChangeFrame(a: AnyChangeFrame, b: AnyChangeFrame, t: number): AnyChangeFrame {
  if (t <= 0) return a
  if (t >= 1) return b
  if (isClimateFrame(a) && isClimateFrame(b)) {
    return {
      ...b,
      fromYear: t < 0.5 ? a.fromYear : b.fromYear,
      toYear: t < 0.5 ? a.toYear : b.toYear,
      name: t < 0.5 ? a.name : b.name,
      fromMean: lerp(a.fromMean, b.fromMean, t),
      toMean: lerp(a.toMean, b.toMean, t),
      delta: lerp(a.delta, b.delta, t),
      deltaPct: lerp(a.deltaPct, b.deltaPct, t),
      rosePct: lerp(a.rosePct, b.rosePct, t),
      fellPct: lerp(a.fellPct, b.fellPct, t),
    }
  }
  if (!isClimateFrame(a) && !isClimateFrame(b)) {
    return {
      ...b,
      fromYear: t < 0.5 ? a.fromYear : b.fromYear,
      toYear: t < 0.5 ? a.toYear : b.toYear,
      name: t < 0.5 ? a.name : b.name,
      fromPopulation: lerp(a.fromPopulation, b.fromPopulation, t),
      toPopulation: lerp(a.toPopulation, b.toPopulation, t),
      delta: lerp(a.delta, b.delta, t),
      deltaPct: lerp(a.deltaPct, b.deltaPct, t),
      grewPct: lerp(a.grewPct, b.grewPct, t),
      shrankPct: lerp(a.shrankPct, b.shrankPct, t),
    }
  }
  return b
}

function drawChrome(
  ctx: CanvasRenderingContext2D,
  frame: AnyChangeFrame,
  climate: ReelClimateChangeTimeline | null | undefined,
  look: ChangeLook,
  fromYear: number,
  toYear: number,
) {
  const cx = REEL_W / 2
  const accent = deltaColor(frame.delta, look)
  const subject =
    climate?.kind === 'temp'
      ? 'Temperature'
      : climate?.kind === 'precip'
        ? 'Precipitation'
        : climate?.kind === 'carbon'
          ? 'Carbon'
          : 'Population'

  // Brand wordmark
  ctx.textBaseline = 'alphabetic'
  ctx.font = `600 72px ${FONT_BRAND}`
  const left = 'Countries'
  const right = 'CoM'
  const leftW = ctx.measureText(left).width
  const dashW = ctx.measureText('-').width
  const rightW = ctx.measureText(right).width
  const wx0 = cx - (leftW + dashW + rightW) / 2
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  ctx.fillText(left, wx0, REEL_WORDMARK_Y)
  ctx.fillStyle = COM
  ctx.fillText('-', wx0 + leftW, REEL_WORDMARK_Y)
  ctx.fillStyle = INK
  ctx.fillText(right, wx0 + leftW + dashW, REEL_WORDMARK_Y)

  ctx.font = `650 96px ${FONT_BRAND}`
  const yearInkTop = REEL_YEAR_Y - (ctx.measureText('1975').actualBoundingBoxAscent || 70)
  drawReelTitle(ctx, reelSubjectTitle(frame.name, subject, fromYear, toYear), yearInkTop)

  // Year span: 1975 → 2025
  ctx.textAlign = 'center'
  ctx.font = `650 96px ${FONT_BRAND}`
  const yFrom = String(frame.fromYear)
  const arrow = ' → '
  const yTo = String(frame.toYear)
  const wFrom = ctx.measureText(yFrom).width
  const wArrow = ctx.measureText(arrow).width
  const wTo = ctx.measureText(yTo).width
  const yx0 = cx - (wFrom + wArrow + wTo) / 2
  ctx.textAlign = 'left'
  ctx.fillStyle = INK_SOFT
  ctx.fillText(yFrom, yx0, REEL_YEAR_Y)
  ctx.fillStyle = INK
  ctx.fillText(arrow, yx0 + wFrom, REEL_YEAR_Y)
  ctx.fillStyle = accent
  ctx.fillText(yTo, yx0 + wFrom + wArrow, REEL_YEAR_Y)

  // Bottom readout band
  const bandTop = MAP_Y + MAP_H
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  if (climate && isClimateFrame(frame)) {
    const unit = climate.unit
    ctx.font = `650 76px ${FONT_BRAND}`
    ctx.fillStyle = accent
    ctx.fillText(formatClimateDelta(frame.delta, unit), cx, bandTop + 102)
    ctx.font = `500 30px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText(
      `${formatClimateMean(frame.fromMean, unit)} → ${formatClimateMean(frame.toMean, unit)}`,
      cx,
      bandTop + 152,
    )
    drawDivergingLegend(
      ctx,
      cx,
      bandTop + 282,
      {
        low: climate.kind === 'temp' ? 'Cooler' : climate.kind === 'precip' ? 'Drier' : 'Lower',
        high: climate.kind === 'temp' ? 'Warmer' : climate.kind === 'precip' ? 'Wetter' : 'Higher',
      },
      look,
    )
    drawAreaShare(
      ctx,
      cx,
      bandTop + 346,
      frame.rosePct,
      frame.fellPct,
      {
        grew: `${Math.round(frame.rosePct)}% of area ${
          climate.kind === 'temp' ? 'warmed' : climate.kind === 'precip' ? 'got wetter' : 'rose'
        }`,
        shrank: `${Math.round(frame.fellPct)}% ${
          climate.kind === 'temp' ? 'cooled' : climate.kind === 'precip' ? 'got drier' : 'fell'
        }`,
      },
      look,
    )
  } else if (!isClimateFrame(frame)) {
    ctx.font = `650 76px ${FONT_BRAND}`
    ctx.fillStyle = accent
    ctx.fillText(formatSignedDelta(frame.delta), cx, bandTop + 102)

    ctx.font = `500 30px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText(
      `${formatSignedPct(frame.deltaPct)}  ·  ${formatCompact(frame.fromPopulation)} → ${formatCompact(frame.toPopulation)}`,
      cx,
      bandTop + 152,
    )
    drawDivergingLegend(ctx, cx, bandTop + 282, undefined, look)
    drawAreaShare(ctx, cx, bandTop + 346, frame.grewPct, frame.shrankPct, undefined, look)
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.font = `500 28px ${FONT_BODY}`
  ctx.fillStyle = INK_SOFT
  ctx.fillText('Credit: https://countries-com.com', cx, REEL_CREDIT_Y)
}

function contentDurationMs(frameCount: number, stepMs: number): number {
  return reelContentDurationMs(frameCount, stepMs, OUTRO_MS)
}

export function ChangeReelPlayer({
  timeline,
  autoRecord = false,
  includeEndCard = true,
  onExported,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrubInputRef = useRef<HTMLInputElement>(null)
  const preparedRef = useRef<PreparedChangeFrame[]>([])
  const mapRef = useRef<MapProjection | null>(null)
  const popIconRef = useRef<HTMLImageElement | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(true)
  const [recording, setRecording] = useState(false)
  const [status, setStatus] = useState('Preparing change maps…')
  const [scrub, setScrub] = useState(0)
  const elapsedRef = useRef(0)
  const lastTsRef = useRef<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const autoStarted = useRef(false)

  const stepMs = useMemo(() => reelStepMs(timeline.fromYear, STEP_MS), [timeline.fromYear])
  const contentDuration = useMemo(
    () => contentDurationMs(timeline.frames.length, stepMs),
    [timeline.frames.length, stepMs],
  )
  const duration = useMemo(
    () => contentDuration + (includeEndCard ? END_CARD_MS : 0),
    [contentDuration, includeEndCard],
  )

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setStatus('Preparing change maps…')
    preparedRef.current = []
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
      const popIcon = await metricIconImage('population')
      if (cancelled) return
      popIconRef.current = popIcon

      const renderHeat = createDivergingHeatmapRenderer(map, 1)
      const look = changeLook(timeline)
      const prepared: PreparedChangeFrame[] = []
      for (let i = 0; i < timeline.frames.length; i++) {
        if (cancelled) return
        const frame = timeline.frames[i]
        setStatus(`Rendering change map ${i + 1}/${timeline.frames.length}…`)
        if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0))
        const heat = frame.change.length ? renderHeat(frame.change, look.stops) : null
        const path = map.pathFor(frame.shape)
        prepared.push({
          frame,
          heat,
          path,
          path2d: path ? new Path2D(path) : null,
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
  }, [timeline])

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
        const span = reelSpanAt(prepared.length, elapsedRef.current, stepMs)
        drawBackdrop(ctx)
        if (prepared.length) {
          const from = prepared[span.from]
          const to = prepared[span.to]
          const sameShape = from.path === to.path
          const land = sameShape || span.t < 0.5 ? from : to
          const frame = blendChangeFrame(from.frame, to.frame, span.from === span.to ? 0 : span.t)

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
            if (land.path2d) {
              ctx.fillStyle = CHANGE_NEUTRAL
              ctx.fill(land.path2d)
              ctx.save()
              ctx.clip(land.path2d)
              if (sameShape) {
                if (from.heat) ctx.drawImage(from.heat, 0, 0, PROJ_W, PROJ_H)
                if (to.heat && span.t > 0 && span.from !== span.to) {
                  ctx.globalAlpha = span.t
                  ctx.drawImage(to.heat, 0, 0, PROJ_W, PROJ_H)
                  ctx.globalAlpha = 1
                }
              } else if (land.heat) {
                ctx.drawImage(land.heat, 0, 0, PROJ_W, PROJ_H)
              }
              ctx.restore()
              ctx.strokeStyle = INK
              ctx.lineWidth = 2.25 / MAP_SCALE_X
              ctx.lineJoin = 'round'
              ctx.stroke(land.path2d)
            }
          })

          const climate = isClimateTimeline(timeline) ? timeline : null
          const look = changeLook(timeline)
          drawBoardSummary(ctx, frame, climate?.unit, look)
          drawChrome(ctx, frame, climate, look, timeline.fromYear, timeline.toYear)
        }
      }

      if (endCardElapsed > 0) {
        drawEndCard(ctx, {
          width: REEL_W,
          height: REEL_H,
          elapsedMs: endCardElapsed,
          popIcon: popIconRef.current,
        })
      }

      raf = requestAnimationFrame(paint)
    }

    raf = requestAnimationFrame(paint)
    return () => {
      cancelAnimationFrame(raf)
      lastTsRef.current = null
    }
  }, [ready, playing, recording, contentDuration, duration, stepMs, includeEndCard, timeline.frames.length, timeline.scaleMax])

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
      const filename = isClimateTimeline(timeline)
        ? `${timeline.id}-${timeline.kind}change-${timeline.fromYear}-${timeline.toYear}.webm`
        : `${timeline.id}-change-${timeline.fromYear}-${timeline.toYear}.webm`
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
      <div className="reel-stage">
        <canvas ref={canvasRef} className="reel-canvas" width={REEL_W} height={REEL_H} />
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
