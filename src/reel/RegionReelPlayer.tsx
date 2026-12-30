import { geoAlbersUsa, geoNaturalEarth1, geoPath } from 'd3-geo'
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson'
import { Circle, Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReelRegionTimeline } from '../api'
import { drawEndCard, END_CARD_FADE_MS, END_CARD_MS } from './reelEndCard'
import { metricIconImage } from './reelIcons'
import { formatCompact, reelContentDurationMs, reelElapsedForFrame, reelSpanAt } from './reelMotion'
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
  reelSubjectTitle,
} from './ReelPlayer'

const COM = '#ff4d1a'
const INK = '#000000'
const INK_SOFT = '#555555'
const PAPER = '#ffffff'
const MIST = '#f2f2f2'
const MISSING = '#d8d8d8'
const OCEAN = '#eef3f8'
const FPS = 30
const STEP_MS = 640
const OUTRO_MS = 1200
const FONT_BRAND = 'Fraunces, "Times New Roman", serif'
const FONT_BODY = 'Figtree, "Segoe UI", sans-serif'

const INCOME_STOPS = ['#f4efe2', '#e8c36a', '#d9783a', '#8d3b32', '#3a2148']
const POP_STOPS = ['#d7e6f8', '#7eaddf', '#1d5fd1', '#163e86', '#0c2248']

type Props = {
  timeline: ReelRegionTimeline
  autoRecord?: boolean
  includeEndCard?: boolean
  onExported?: (blob: Blob, filename: string) => void | boolean | Promise<void | boolean>
}

function preferredMime(): string {
  const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  for (const type of types) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type
  }
  return 'video/webm'
}

function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a)
  const [br, bg, bb] = hexToRgb(b)
  const ch = (x: number, y: number) => Math.round(x + (y - x) * t)
  return `rgb(${ch(ar, br)}, ${ch(ag, bg)}, ${ch(ab, bb)})`
}

function colorFor(value: number | undefined, min: number, max: number, stops: string[]): string {
  if (value == null || !(value > 0) || !(max > min) || !(min > 0)) return MISSING
  const lo = Math.log(min)
  const hi = Math.log(max)
  const t = Math.max(0, Math.min(1, (Math.log(value) - lo) / (hi - lo || 1)))
  const scaled = t * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(scaled))
  return mix(stops[i], stops[i + 1], scaled - i)
}

function formatValue(metric: ReelRegionTimeline['metric'], value: number): string {
  if (metric === 'population') return formatCompact(value)
  if (value >= 1000) return `$${Math.round(value).toLocaleString('en-US')}`
  return `$${Math.round(value)}`
}

function drawWordmark(ctx: CanvasRenderingContext2D) {
  const cx = REEL_W / 2
  ctx.textBaseline = 'alphabetic'
  ctx.font = `600 72px ${FONT_BRAND}`
  const left = 'Countries'
  const right = 'CoM'
  const leftW = ctx.measureText(left).width
  const dashW = ctx.measureText('-').width
  const total = leftW + dashW + ctx.measureText(right).width
  const wx0 = cx - total / 2
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  ctx.fillText(left, wx0, REEL_WORDMARK_Y)
  ctx.fillStyle = COM
  ctx.fillText('-', wx0 + leftW, REEL_WORDMARK_Y)
  ctx.fillStyle = INK
  ctx.fillText(right, wx0 + leftW + dashW, REEL_WORDMARK_Y)
}

function drawChrome(ctx: CanvasRenderingContext2D, timeline: ReelRegionTimeline, year: number) {
  const cx = REEL_W / 2
  drawWordmark(ctx)
  drawReelTitle(ctx, reelSubjectTitle(timeline.name, timeline.label, timeline.fromYear, timeline.toYear))

  ctx.textAlign = 'center'
  ctx.font = `650 110px ${FONT_BRAND}`
  ctx.fillStyle = COM
  ctx.fillText(String(year), cx, REEL_YEAR_Y)

  const legendY = MAP_Y + MAP_H + 28
  ctx.fillStyle = INK
  ctx.font = `600 24px ${FONT_BODY}`
  ctx.textAlign = 'left'
  ctx.fillText(formatValue(timeline.metric, timeline.min), MAP_X, legendY + 52)
  ctx.textAlign = 'right'
  ctx.fillText(formatValue(timeline.metric, timeline.max), MAP_X + MAP_W, legendY + 52)
  ctx.textAlign = 'center'
  ctx.fillStyle = INK_SOFT
  ctx.font = `500 22px ${FONT_BODY}`
  ctx.fillText(timeline.unit, cx, legendY + 82)
  ctx.font = `500 20px ${FONT_BODY}`
  ctx.fillText(timeline.note, cx, legendY + 118, MAP_W)

  ctx.fillStyle = INK_SOFT
  ctx.font = `500 28px ${FONT_BODY}`
  ctx.fillText('Credit: https://countries-com.com', cx, REEL_CREDIT_Y)
}

function drawLegend(ctx: CanvasRenderingContext2D, stops: string[]) {
  const x = MAP_X
  const y = MAP_Y + MAP_H + 28
  const gradient = ctx.createLinearGradient(x, 0, x + MAP_W, 0)
  stops.forEach((stop, i) => gradient.addColorStop(i / (stops.length - 1), stop))
  ctx.fillStyle = gradient
  ctx.fillRect(x, y, MAP_W, 22)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2
  ctx.strokeRect(x, y, MAP_W, 22)
}

export function RegionReelPlayer({
  timeline,
  autoRecord = false,
  includeEndCard = true,
  onExported,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrubInputRef = useRef<HTMLInputElement>(null)
  const popIconRef = useRef<HTMLImageElement | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(true)
  const [recording, setRecording] = useState(false)
  const [status, setStatus] = useState('Drawing borders…')
  const elapsedRef = useRef(0)
  const lastTsRef = useRef<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const autoStarted = useRef(false)

  const contentDuration = useMemo(
    () => reelContentDurationMs(timeline.frames.length, STEP_MS, OUTRO_MS),
    [timeline.frames.length],
  )
  const duration = contentDuration + (includeEndCard ? END_CARD_MS : 0)
  const stops = timeline.metric === 'income' ? INCOME_STOPS : POP_STOPS

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setStatus('Drawing borders…')
    elapsedRef.current = 0
    autoStarted.current = false
    void metricIconImage('population').then((icon) => {
      if (!cancelled) popIconRef.current = icon
    })
    const t = window.setTimeout(() => {
      if (cancelled) return
      setReady(true)
      setStatus('Ready')
      setPlaying(true)
    }, 30)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [timeline])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !ready) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const collection = timeline.shapes as FeatureCollection<Polygon | MultiPolygon>
    const projection =
      timeline.scope === 'us'
        ? geoAlbersUsa().fitExtent(
            [
              [MAP_X + 28, MAP_Y + 18],
              [MAP_X + MAP_W - 28, MAP_Y + MAP_H - 18],
            ],
            collection,
          )
        : geoNaturalEarth1().fitExtent(
            [
              [MAP_X + 16, MAP_Y + 12],
              [MAP_X + MAP_W - 16, MAP_Y + MAP_H - 12],
            ],
            collection,
          )
    const path = geoPath(projection, ctx)

    const paint = (ts: number) => {
      if (lastTsRef.current == null) lastTsRef.current = ts
      const dt = ts - lastTsRef.current
      lastTsRef.current = ts
      if (playing || recording) elapsedRef.current = Math.min(duration, elapsedRef.current + dt)

      const contentElapsed = Math.min(elapsedRef.current, contentDuration)
      const endCardElapsed = includeEndCard ? Math.max(0, elapsedRef.current - contentDuration) : 0
      const span = reelSpanAt(timeline.frames.length, contentElapsed, STEP_MS)
      const frameIndex = span.t >= 1 ? span.to : span.from
      const frame = timeline.frames[frameIndex] ?? timeline.frames[0]

      const bg = ctx.createLinearGradient(0, 0, 0, REEL_H)
      bg.addColorStop(0, MIST)
      bg.addColorStop(0.35, PAPER)
      bg.addColorStop(1, MIST)
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, REEL_W, REEL_H)
      ctx.fillStyle = OCEAN
      ctx.fillRect(MAP_X, MAP_Y, MAP_W, MAP_H)
      ctx.strokeStyle = INK
      ctx.lineWidth = 3
      ctx.strokeRect(MAP_X, MAP_Y, MAP_W, MAP_H)

      for (const feature of timeline.shapes.features) {
        ctx.beginPath()
        path(feature as never)
        ctx.fillStyle = colorFor(frame.values[feature.properties.id], timeline.min, timeline.max, stops)
        ctx.fill()
        ctx.strokeStyle = INK
        ctx.lineWidth = timeline.scope === 'us' ? 1.6 : 0.9
        ctx.stroke()
      }

      drawLegend(ctx, stops)
      drawChrome(ctx, timeline, frame.year)

      if (endCardElapsed > 0) {
        ctx.save()
        ctx.globalAlpha = Math.min(1, endCardElapsed / END_CARD_FADE_MS)
        drawEndCard(ctx, {
          width: REEL_W,
          height: REEL_H,
          elapsedMs: endCardElapsed,
          popIcon: popIconRef.current,
        })
        ctx.restore()
      }

      if (!recording && scrubInputRef.current && scrubInputRef.current.value !== String(frameIndex)) {
        scrubInputRef.current.value = String(frameIndex)
      }

      if (elapsedRef.current >= duration) {
        setPlaying(false)
        if (recording && recorderRef.current?.state === 'recording') recorderRef.current.stop()
      }
      raf = requestAnimationFrame(paint)
    }

    raf = requestAnimationFrame(paint)
    return () => {
      cancelAnimationFrame(raf)
      lastTsRef.current = null
    }
  }, [ready, playing, recording, contentDuration, duration, includeEndCard, timeline, stops])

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
      const filename = `${timeline.id}-regions-${timeline.metric}-${timeline.fromYear}-${timeline.toYear}.webm`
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
    setRecording(true)
    setPlaying(true)
    setStatus('Recording…')
    recorder.start(200)
  }

  useEffect(() => {
    if (!autoRecord || !ready || autoStarted.current) return
    autoStarted.current = true
    void startRecording()
  }, [autoRecord, ready])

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
            max={Math.max(0, timeline.frames.length - 1)}
            step={1}
            defaultValue={0}
            disabled={!ready || recording}
            onChange={(e) => {
              const index = Number(e.target.value)
              elapsedRef.current = reelElapsedForFrame(index, timeline.frames.length, STEP_MS)
              setPlaying(false)
            }}
          />
        </label>
      </div>
    </div>
  )
}
