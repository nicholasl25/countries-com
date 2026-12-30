import { Circle, Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReelLanduseFrame, ReelLanduseTimeline, ReelUrbanFrame, ReelUrbanTimeline } from '../api'
import { createMapProjection, type MapProjection } from '../geo'
import {
  createCategoricalHeatmapRenderer,
  createHeatmapRenderer,
  LANDUSE_COLORS,
  URBAN_HEAT_STOPS,
} from '../heatmap'
import { drawEndCard, END_CARD_FADE_MS, END_CARD_MS } from './reelEndCard'
import { metricIconImage } from './reelIcons'
import { formatCompact, lerp, reelContentDurationMs, reelElapsedForFrame, reelSpanAt } from './reelMotion'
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
const LAND = '#d9d0c1'

const FONT_BRAND = 'Fraunces, "Times New Roman", serif'
const FONT_BODY = 'Figtree, "Segoe UI", sans-serif'

const PROJ_W = 480
const PROJ_H = 480
const MAP_SCALE_X = MAP_W / PROJ_W
const MAP_SCALE_Y = MAP_H / PROJ_H

const STEP_MS = 1180
const OUTRO_MS = 1400
const FPS = 30

type LayerFrame = ReelLanduseFrame | ReelUrbanFrame

type PreparedLayerFrame = {
  frame: LayerFrame
  heat: HTMLCanvasElement | null
  path: string
  path2d: Path2D | null
}

type Props = {
  timeline: ReelLanduseTimeline | ReelUrbanTimeline
  autoRecord?: boolean
  includeEndCard?: boolean
  onExported?: (blob: Blob, filename: string) => void | boolean | Promise<void | boolean>
}

function preferredMime(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  for (const type of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) return type
  }
  return 'video/webm'
}

function isLanduse(frame: LayerFrame): frame is ReelLanduseFrame {
  return 'croplandPct' in frame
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

function drawWordmark(ctx: CanvasRenderingContext2D) {
  const cx = REEL_W / 2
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
}

function drawClassLegend(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  items: { color: string; label: string }[],
) {
  ctx.font = `600 32px ${FONT_BODY}`
  const sw = 22
  const gap = 10
  const itemGap = 24
  const widths = items.map((it) => sw + gap + ctx.measureText(it.label).width)
  const total = widths.reduce((a, b) => a + b, 0) + itemGap * (items.length - 1)
  let x = cx - total / 2
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  items.forEach((it, i) => {
    ctx.fillStyle = it.color
    ctx.fillRect(x, y - sw / 2, sw, sw)
    ctx.strokeStyle = INK
    ctx.lineWidth = 2
    ctx.strokeRect(x + 1, y - sw / 2 + 1, sw - 2, sw - 2)
    x += sw + gap
    ctx.fillStyle = INK
    ctx.fillText(it.label, x, y)
    x += ctx.measureText(it.label).width + (i < items.length - 1 ? itemGap : 0)
  })
}

function drawUrbanLegend(ctx: CanvasRenderingContext2D, cx: number, y: number) {
  const barW = 380
  const barH = 22
  const low = 'Rural'
  const high = 'Urban'
  ctx.font = `600 36px ${FONT_BODY}`
  const lowW = ctx.measureText(low).width
  const highW = ctx.measureText(high).width
  const gap = 16
  const total = lowW + gap + barW + gap + highW
  const x0 = cx - total / 2
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  ctx.fillText(low, x0, y)
  const barX = x0 + lowW + gap
  const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0)
  URBAN_HEAT_STOPS.forEach((c, i) => grad.addColorStop(i / (URBAN_HEAT_STOPS.length - 1), c))
  ctx.fillStyle = grad
  ctx.fillRect(barX, y - barH / 2, barW, barH)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.5
  ctx.strokeRect(barX + 1.25, y - barH / 2 + 1.25, barW - 2.5, barH - 2.5)
  ctx.fillStyle = INK
  ctx.fillText(high, barX + barW + gap, y)
}

function blendLayerFrame(a: LayerFrame, b: LayerFrame, t: number): LayerFrame {
  if (t <= 0) return a
  if (t >= 1) return b
  if (isLanduse(a) && isLanduse(b)) {
    return {
      ...b,
      year: t < 0.5 ? a.year : b.year,
      name: t < 0.5 ? a.name : b.name,
      croplandKm2: lerp(a.croplandKm2, b.croplandKm2, t),
      pastureKm2: lerp(a.pastureKm2, b.pastureKm2, t),
      rangelandKm2: lerp(a.rangelandKm2, b.rangelandKm2, t),
      croplandPct: lerp(a.croplandPct, b.croplandPct, t),
      pasturePct: lerp(a.pasturePct, b.pasturePct, t),
      rangelandPct: lerp(a.rangelandPct, b.rangelandPct, t),
      otherPct: lerp(a.otherPct, b.otherPct, t),
    }
  }
  const ua = a as ReelUrbanFrame
  const ub = b as ReelUrbanFrame
  return {
    ...ub,
    year: t < 0.5 ? ua.year : ub.year,
    name: t < 0.5 ? ua.name : ub.name,
    urbanPopulation: lerp(ua.urbanPopulation, ub.urbanPopulation, t),
    ruralPopulation: lerp(ua.ruralPopulation, ub.ruralPopulation, t),
    urbanPct: lerp(ua.urbanPct, ub.urbanPct, t),
    ruralPct: lerp(ua.ruralPct, ub.ruralPct, t),
  }
}

function drawChrome(
  ctx: CanvasRenderingContext2D,
  frame: LayerFrame,
  kind: 'landuse' | 'urban',
  fromYear: number,
  toYear: number,
) {
  const cx = REEL_W / 2
  drawWordmark(ctx)
  drawReelTitle(ctx, reelSubjectTitle(frame.name, kind === 'landuse' ? 'Land use' : 'Urban', fromYear, toYear))

  ctx.textAlign = 'center'
  ctx.font = `650 110px ${FONT_BRAND}`
  ctx.fillStyle = COM
  ctx.fillText(String(frame.year), cx, REEL_YEAR_Y)

  const bandTop = MAP_Y + MAP_H
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  if (kind === 'landuse' && isLanduse(frame)) {
    ctx.font = `650 52px ${FONT_BRAND}`
    ctx.fillStyle = INK
    ctx.fillText(`${Math.round(frame.croplandPct)}% cropland`, cx, bandTop + 96)
    ctx.font = `500 28px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText(
      `${Math.round(frame.pasturePct)}% pasture  ·  ${Math.round(frame.rangelandPct)}% rangeland`,
      cx,
      bandTop + 148,
    )
    drawClassLegend(ctx, cx, bandTop + 316, [
      { color: LANDUSE_COLORS[2], label: 'Cropland' },
      { color: LANDUSE_COLORS[3], label: 'Pasture' },
      { color: LANDUSE_COLORS[4], label: 'Range' },
      { color: LANDUSE_COLORS[1], label: 'Other' },
    ])
  } else {
    const urban = frame as ReelUrbanFrame
    ctx.font = `650 52px ${FONT_BRAND}`
    ctx.fillStyle = INK
    ctx.fillText(`${Math.round(urban.urbanPct)}% urban`, cx, bandTop + 96)
    ctx.font = `500 28px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText(
      `${formatCompact(urban.urbanPopulation)} urban  ·  ${formatCompact(urban.ruralPopulation)} rural`,
      cx,
      bandTop + 148,
    )
    drawUrbanLegend(ctx, cx, bandTop + 316)
  }

  ctx.textAlign = 'center'
  ctx.font = `500 28px ${FONT_BODY}`
  ctx.fillStyle = INK_SOFT
  ctx.fillText('Credit: https://countries-com.com', cx, REEL_CREDIT_Y)
}

export function LayerReelPlayer({
  timeline,
  autoRecord = false,
  includeEndCard = true,
  onExported,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scrubInputRef = useRef<HTMLInputElement>(null)
  const preparedRef = useRef<PreparedLayerFrame[]>([])
  const mapRef = useRef<MapProjection | null>(null)
  const popIconRef = useRef<HTMLImageElement | null>(null)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(true)
  const [recording, setRecording] = useState(false)
  const [status, setStatus] = useState('Preparing maps…')
  const [scrub, setScrub] = useState(0)
  const elapsedRef = useRef(0)
  const lastTsRef = useRef<number | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const autoStarted = useRef(false)

  const stepMs = useMemo(() => reelStepMs(timeline.fromYear, STEP_MS), [timeline.fromYear])
  const contentDuration = useMemo(
    () => reelContentDurationMs(timeline.frames.length, stepMs, OUTRO_MS),
    [timeline.frames.length, stepMs],
  )
  const duration = useMemo(
    () => contentDuration + (includeEndCard ? END_CARD_MS : 0),
    [contentDuration, includeEndCard],
  )

  useEffect(() => {
    let cancelled = false
    setReady(false)
    setStatus('Preparing maps…')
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

      const renderLand = createCategoricalHeatmapRenderer(map, 1)
      const renderUrban = createHeatmapRenderer(map, 1)
      const prepared: PreparedLayerFrame[] = []
      for (let i = 0; i < timeline.frames.length; i++) {
        if (cancelled) return
        const frame = timeline.frames[i]
        setStatus(`Rendering map ${i + 1}/${timeline.frames.length}…`)
        if (i % 3 === 0) await new Promise((r) => setTimeout(r, 0))
        const heat = frame.density.length
          ? timeline.kind === 'landuse'
            ? renderLand(frame.density, LANDUSE_COLORS)
            : renderUrban(frame.density, URBAN_HEAT_STOPS)
          : null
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
          const frame = blendLayerFrame(from.frame, to.frame, span.from === span.to ? 0 : span.t)

          withMapSpace(ctx, () => {
            ctx.fillStyle = PAPER
            ctx.fillRect(0, 0, PROJ_W, PROJ_H)
            ctx.strokeStyle = INK
            ctx.lineWidth = 3 / MAP_SCALE_X
            ctx.strokeRect(1.5 / MAP_SCALE_X, 1.5 / MAP_SCALE_X, PROJ_W - 3 / MAP_SCALE_X, PROJ_H - 3 / MAP_SCALE_X)
            if (land.path2d) {
              ctx.fillStyle = LAND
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

          drawChrome(ctx, frame, timeline.kind, timeline.fromYear, timeline.toYear)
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
  }, [ready, playing, recording, contentDuration, duration, stepMs, includeEndCard, timeline.frames.length, timeline.kind])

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
      const filename = `${timeline.id}-${timeline.kind}-${timeline.fromYear}-${timeline.toYear}.webm`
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
