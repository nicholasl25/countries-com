import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import type { DensityGrid, LatLon, MetricId, TerritoryShape } from '../api'
import { appleMapsUrl, createMapProjection, formatLatLon, googleMapsUrl, MAP_HEIGHT, MAP_WIDTH } from '../geo'
import { HEAT_STOPS, renderHeatmap } from '../heatmap'
import { METRICS } from '../metrics'

export type OverlayCom = {
  id: string
  point: LatLon
  color: string
  label: string
  /** People stays a red dot; other metrics use an icon badge */
  metric: MetricId
  /** No mass for this metric — gray crossed pin + message popup */
  missing?: boolean
  /** Shown in red when `missing` (instead of coords / map links) */
  missingMessage?: string
  /** Screen-space nudge so stacked missing pins stay clickable */
  pixelOffset?: { x: number; y: number }
  /** Capital city population, when this overlay is a capital pin */
  population?: number | null
  /** Territory / region line for a capital popup */
  location?: string
}

type Props = {
  shape: TerritoryShape
  label: string
  /** Territory name, used to label the CoM pin in Apple Maps ("Australia CoM") */
  placeName?: string
  /** Where the player clicked (black X) */
  guess?: LatLon | null
  /** The true center of mass (theme-colored dot) */
  trueCom?: LatLon | null
  /** Fill color for the primary CoM dot (defaults to CSS `--com`) */
  comColor?: string
  /** Label for the primary CoM popup title */
  comLabel?: string
  /** People = red dot; forest / lights / cows = icon badge on the heat map */
  comMetric?: MetricId
  /** Mass spread; drawn as rings at 1σ, 2σ and 3σ around the CoM */
  sigmaKm?: number | null
  /** Heat map drawn inside the border */
  density?: DensityGrid[] | null
  /** Heat map colors, sparse to dense (see `HEAT_STOPS`) */
  heatStops?: readonly string[]
  /** Extra CoM dots for catalog comparison (land color stays unchanged). */
  overlayComs?: OverlayCom[]
  /** Capital city population for the primary pin popup */
  capitalPopulation?: number | null
  /** Territory / region line for the primary capital popup */
  capitalLocation?: string
  /** Capitals play uses an in-map reveal card instead of the small pin popup. */
  capitalPinPopup?: boolean
  /** Called when the primary capital pin is clicked and the pin popup is off. */
  onCapitalPin?: () => void
  /** Called on click with the clicked location. It can be outside the border,
   * since a center of mass can land in the sea or a neighboring country. */
  onPick?: (point: LatLon) => void
}

/**
 * Game/random: people stays a red dot. Catalog overlays: every metric
 * (including people) uses a white disc + icon so the legend matches the map.
 */
function ComMark({
  metric,
  color,
  icon = false,
  missing = false,
}: {
  metric: MetricId
  color?: string
  icon?: boolean
  missing?: boolean
}): ReactNode {
  const useIcon = icon || metric === 'capital'
  if (metric === 'population' && !useIcon) {
    return <circle r="5" className="pin-core com" style={color ? { fill: color } : undefined} />
  }
  const Icon = METRICS[metric].icon
  const stroke = missing ? '#9a9a9a' : (color ?? METRICS[metric].comColor)
  return (
    <g className={`pin-icon-mark${missing ? ' is-nodata' : ''}`}>
      <circle r="10" className="pin-icon-disc" />
      <g transform="translate(-8 -8) scale(0.667)" style={{ color: stroke }}>
        <Icon width={24} height={24} stroke={stroke} />
      </g>
      {missing && <path className="pin-nodata-strike" d="M -8 8 L 8 -8" />}
    </g>
  )
}

/** Top-left corner of the visible area in map units, and the zoom factor. */
type View = { x: number; y: number; k: number }
type MapRect = { x: number; y: number; width: number; height: number }

const FULL_VIEW: View = { x: 0, y: 0, k: 1 }
const MAX_ZOOM = 256
/** A press that moves less than this is a click (a guess), not a drag. */
const DRAG_THRESHOLD_PX = 5
/** Heat map pixels per map unit. It's drawn once and scaled with the zoom;
 * each doubling quadruples the render time (~180 ms at 2). */
const HEATMAP_SCALE = 2
const X_PATH = 'M -6 -6 L 6 6 M 6 -6 L -6 6'

function viewRect({ x, y, k }: View): MapRect {
  return { x, y, width: MAP_WIDTH / k, height: MAP_HEIGHT / k }
}

function clampView({ x, y, k }: View): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, k))
  const { width, height } = viewRect({ x, y, k: zoom })
  return {
    k: zoom,
    x: Math.min(MAP_WIDTH - width, Math.max(0, x)),
    y: Math.min(MAP_HEIGHT - height, Math.max(0, y)),
  }
}

/** Zooms by `factor`, keeping the map point (px, py) at the same spot on screen. */
function zoomAround(view: View, factor: number, px: number, py: number): View {
  const k = Math.min(MAX_ZOOM, Math.max(1, view.k * factor))
  const r = view.k / k
  return clampView({ k, x: px - (px - view.x) * r, y: py - (py - view.y) * r })
}

/** Screen position to map units, plus screen pixels per map unit. */
function toMap(svg: SVGSVGElement, view: View, clientX: number, clientY: number) {
  const box = svg.getBoundingClientRect()
  const rect = viewRect(view)
  // The SVG letterboxes (preserveAspectRatio "meet") when the board isn't 4:3.
  const scale = Math.min(box.width / rect.width, box.height / rect.height)
  return {
    x: rect.x + (clientX - box.left - (box.width - rect.width * scale) / 2) / scale,
    y: rect.y + (clientY - box.top - (box.height - rect.height * scale) / 2) / scale,
    scale,
  }
}

/** Map units to pixels from the top-left corner of an SVG of size `box`. */
function toBoard(box: { width: number; height: number }, view: View, x: number, y: number) {
  const rect = viewRect(view)
  const scale = Math.min(box.width / rect.width, box.height / rect.height)
  return {
    left: (box.width - rect.width * scale) / 2 + (x - rect.x) * scale,
    top: (box.height - rect.height * scale) / 2 + (y - rect.y) * scale,
  }
}

/** Details for a CoM, anchored above the dot (below it near the top edge). */
type ComPopupProps = {
  point: LatLon
  placeName?: string
  title?: string
  left: number
  top: number
  onClose: () => void
  /** No-data overlay: red note instead of coords / map links */
  missingMessage?: string
  /** Capital pin: city name, population, and location instead of a CoM label */
  capital?: boolean
  population?: number | null
  location?: string
}

function ComPopup({
  point,
  placeName,
  title = 'True center of mass',
  left,
  top,
  onClose,
  missingMessage,
  capital = false,
  population,
  location,
}: ComPopupProps) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className={`com-popup${top < 120 ? ' is-below' : ''}${missingMessage ? ' is-nodata' : ''}${capital ? ' is-capital' : ''}`}
      style={{ left, top }}
      role="dialog"
      aria-label={title}
    >
      <button type="button" className="com-popup-close" aria-label="Close" onClick={onClose}>
        ×
      </button>
      <p className="com-popup-title">{title}</p>
      {missingMessage ? (
        <p className="com-popup-nodata">{missingMessage}</p>
      ) : capital ? (
        <>
          <dl className="com-popup-facts">
            {population != null && population > 0 && (
              <div>
                <dt>Population</dt>
                <dd>{population.toLocaleString()}</dd>
              </div>
            )}
            <div>
              <dt>Location</dt>
              <dd>{location}</dd>
              <dd className="com-popup-coords">{formatLatLon(point)}</dd>
            </div>
          </dl>
          <a className="com-popup-link" href={googleMapsUrl(point)} target="_blank" rel="noreferrer">
            Open in Google Maps ›
          </a>
          <a
            className="com-popup-link"
            href={appleMapsUrl(point, title)}
            target="_blank"
            rel="noreferrer"
          >
            Open in Apple Maps ›
          </a>
        </>
      ) : (
        <>
          <p className="com-popup-coords">{formatLatLon(point)}</p>
          <a className="com-popup-link" href={googleMapsUrl(point)} target="_blank" rel="noreferrer">
            Open in Google Maps ›
          </a>
          <a
            className="com-popup-link"
            href={appleMapsUrl(point, placeName ? `${placeName} CoM` : 'Center of mass')}
            target="_blank"
            rel="noreferrer"
          >
            Open in Apple Maps ›
          </a>
        </>
      )}
    </div>
  )
}

/** Remount (with a `key`) to reset the zoom when showing a different territory. */
export function TerritoryMap({
  shape,
  label,
  placeName,
  guess,
  trueCom,
  comColor,
  comLabel = 'True center of mass',
  comMetric = 'population',
  sigmaKm,
  density,
  heatStops = HEAT_STOPS,
  overlayComs = [],
  capitalPopulation,
  capitalLocation,
  capitalPinPopup = true,
  onCapitalPin,
  onPick,
}: Props) {
  const clipId = `land-${useId().replace(/:/g, '')}`
  // Bare `url(#id)` can resolve against the wrong base in some browsers.
  // Pin clip/fill refs to the current path so heat maps stay clipped.
  const clipUrl = useMemo(() => {
    const base = `${window.location.origin}${window.location.pathname}${window.location.search}`
    return `url(${base}#${clipId})`
  }, [clipId])
  const map = useMemo(() => createMapProjection(shape), [shape])
  const svgRef = useRef<SVGSVGElement>(null)

  const [view, setViewState] = useState(FULL_VIEW)
  const viewRef = useRef(view)
  function setView(next: View) {
    viewRef.current = next
    setViewState(next)
  }

  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const press = useRef({ moved: false, startX: 0, startY: 0 })
  const [panning, setPanning] = useState(false)
  const [comOpen, setComOpen] = useState<string | null>(null)
  const [svgSize, setSvgSize] = useState<{ width: number; height: number } | null>(null)
  /** Keyboard cursor position while placing a guess (Enter confirms). */
  const [kbCursor, setKbCursor] = useState<LatLon | null>(null)
  /** Only draw the cursor after arrow-key use — never a black circle for mouse/touch play. */
  const [kbRevealed, setKbRevealed] = useState(false)

  useEffect(() => {
    if (!onPick) {
      setKbCursor(null)
      setKbRevealed(false)
      return
    }
    const { x, y, width, height } = viewRect(viewRef.current)
    setKbCursor(map.unproject(x + width / 2, y + height / 2))
    setKbRevealed(false)
  }, [onPick, map])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const observer = new ResizeObserver(([entry]) => {
      setSvgSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(svg)
    return () => observer.disconnect()
  }, [])

  const heatmap = useMemo(
    () => (density ? renderHeatmap(map, density, HEATMAP_SCALE, heatStops) : null),
    [map, density, heatStops],
  )
  const rings = useMemo(
    () => (trueCom && sigmaKm ? [1, 2, 3].map((n) => map.circle(trueCom, n * sigmaKm)) : []),
    [map, trueCom, sigmaKm],
  )

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    function onWheel(event: WheelEvent) {
      const current = viewRef.current
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY
      // Let the page scroll when the map can't zoom out any further.
      if (current.k <= 1 && delta > 0) return
      event.preventDefault()
      const p = toMap(svg!, current, event.clientX, event.clientY)
      // Trackpad pinches arrive as ctrl+wheel with small deltas.
      const next = zoomAround(current, Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), p.x, p.y)
      viewRef.current = next
      setViewState(next)
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [])

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    setComOpen(null)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.current.size === 1) {
      press.current = { moved: false, startX: event.clientX, startY: event.clientY }
    } else {
      press.current.moved = true // a pinch never places a guess
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const prev = pointers.current.get(event.pointerId)
    if (!prev) return
    const svg = event.currentTarget
    const cur = { x: event.clientX, y: event.clientY }
    const current = viewRef.current

    if (pointers.current.size === 1) {
      const dragged = Math.hypot(cur.x - press.current.startX, cur.y - press.current.startY)
      if (!press.current.moved && dragged < DRAG_THRESHOLD_PX) return
      press.current.moved = true
      setPanning(true)
      const { scale } = toMap(svg, current, cur.x, cur.y)
      setView(clampView({ ...current, x: current.x - (cur.x - prev.x) / scale, y: current.y - (cur.y - prev.y) / scale }))
    } else if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
      if (!other) return
      const before = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2, d: Math.hypot(prev.x - other.x, prev.y - other.y) }
      const after = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2, d: Math.hypot(cur.x - other.x, cur.y - other.y) }
      if (before.d > 0) {
        const mid = toMap(svg, current, before.x, before.y)
        const zoomed = zoomAround(current, after.d / before.d, mid.x, mid.y)
        const { scale } = toMap(svg, zoomed, 0, 0)
        setView(clampView({ ...zoomed, x: zoomed.x - (after.x - before.x) / scale, y: zoomed.y - (after.y - before.y) / scale }))
      }
    }
    pointers.current.set(event.pointerId, cur)
  }

  function onPointerUp(event: PointerEvent<SVGSVGElement>) {
    if (!pointers.current.delete(event.pointerId)) return
    if (pointers.current.size > 0) return
    setPanning(false)
    if (press.current.moved || !onPick) return
    const p = toMap(event.currentTarget, viewRef.current, event.clientX, event.clientY)
    const point = map.unproject(p.x, p.y)
    if (point) onPick(point)
  }

  function onPointerCancel(event: PointerEvent<SVGSVGElement>) {
    pointers.current.delete(event.pointerId)
    press.current.moved = true
    if (pointers.current.size === 0) setPanning(false)
  }

  function zoomBy(factor: number) {
    const { x, y, width, height } = viewRect(view)
    setView(zoomAround(view, factor, x + width / 2, y + height / 2))
  }

  function onMapKeyDown(event: ReactKeyboardEvent<SVGSVGElement>) {
    if (!onPick) return
    const cursor = kbCursor
    if (!cursor) return

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onPick(cursor)
      return
    }

    const stepKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']
    if (!stepKeys.includes(event.key)) return
    event.preventDefault()

    const { width } = viewRect(viewRef.current)
    const step = width * (event.shiftKey ? 0.01 : 0.04)
    const xy = map.toXY(cursor)
    let nextX = xy.x
    let nextY = xy.y
    if (event.key === 'ArrowLeft') nextX -= step
    if (event.key === 'ArrowRight') nextX += step
    if (event.key === 'ArrowUp') nextY -= step
    if (event.key === 'ArrowDown') nextY += step
    const next = map.unproject(nextX, nextY)
    if (next) {
      setKbCursor(next)
      setKbRevealed(true)
    }
  }

  const rect = viewRect(view)
  const pinScale = `scale(${1 / view.k})`
  const guessXY = guess ? map.toXY(guess) : null
  const kbXY = onPick && kbRevealed && kbCursor ? map.toXY(kbCursor) : null
  const comXY = trueCom ? map.toXY(trueCom) : null
  const overlays = overlayComs.map((o) => {
    const xy = map.toXY(o.point)
    const dx = o.pixelOffset?.x ?? 0
    const dy = o.pixelOffset?.y ?? 0
    // pixelOffset is in screen px at zoom 1; divide by k so it stays fixed on screen.
    return { ...o, xy: { x: xy.x + dx / view.k, y: xy.y + dy / view.k } }
  })
  const openOverlay = overlays.find((o) => o.id === comOpen)

  return (
    <>
      <svg
        ref={svgRef}
        className={`map${onPick ? ' is-pickable' : ''}${panning ? ' is-panning' : ''}`}
        viewBox={`${rect.x} ${rect.y} ${rect.width} ${rect.height}`}
        role="img"
        tabIndex={onPick ? 0 : undefined}
        aria-label={
          onPick
            ? `${label} Use arrow keys to move the crosshair, Enter to place your guess, or click.`
            : label
        }
        onKeyDown={onMapKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        <defs>
          <clipPath id={clipId}>
            <path d={map.path} />
          </clipPath>
        </defs>

        <rect className="map-frame" x="0" y="0" width={MAP_WIDTH} height={MAP_HEIGHT} />
        <path className="territory" d={map.path} />

        {heatmap && (
          <>
            <image
              className="heatmap"
              href={heatmap}
              x="0"
              y="0"
              width={MAP_WIDTH}
              height={MAP_HEIGHT}
              clipPath={clipUrl}
            />
            <path className="territory-edge" d={map.path} />
          </>
        )}

        {rings.length > 0 && (
          <g className="sigma-rings" aria-hidden="true">
            {rings.map((d, i) => (
              <path key={i} className={`sigma-ring sigma-${i + 1}`} d={d} />
            ))}
            <g clipPath={clipUrl}>
              {rings.map((d, i) => (
                <path key={i} className={`sigma-ring sigma-${i + 1} on-land`} d={d} />
              ))}
            </g>
          </g>
        )}

        {guessXY && comXY && (
          <>
            {/* Black over the white background, white over the territory. */}
            <line className="com-link" x1={guessXY.x} y1={guessXY.y} x2={comXY.x} y2={comXY.y} />
            <line
              className="com-link on-land"
              x1={guessXY.x}
              y1={guessXY.y}
              x2={comXY.x}
              y2={comXY.y}
              clipPath={clipUrl}
            />
          </>
        )}

        {kbXY && !guessXY && (
          <g
            transform={`translate(${kbXY.x} ${kbXY.y}) ${pinScale}`}
            aria-hidden="true"
            className="pin pin-kb"
          >
            <circle className="kb-cursor" r="7" />
            <circle className="kb-cursor-dot" r="2" />
          </g>
        )}

        {guessXY && (
          <g transform={`translate(${guessXY.x} ${guessXY.y}) ${pinScale}`} aria-label="Your guess">
            <g className="pin pin-guess">
              <path className="guess-x-halo" d={X_PATH} />
              <path className="guess-x" d={X_PATH} />
            </g>
          </g>
        )}

        {overlays.map((o) => (
          <g
            key={o.id}
            className={`pin-link${o.missing ? ' is-nodata' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={
              o.missing
                ? `${o.label}: no data for this territory`
                : o.metric === 'capital'
                  ? o.label
                  : `${o.label} center of mass`
            }
            aria-expanded={comOpen === o.id}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setComOpen((open) => (open === o.id ? null : o.id))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setComOpen((open) => (open === o.id ? null : o.id))
              }
            }}
          >
            <g transform={`translate(${o.xy.x} ${o.xy.y}) ${pinScale}`}>
              <g className={`pin pin-com${o.missing ? ' is-nodata' : ''}`}>
                <circle r="14" className="pin-hit" />
                <ComMark metric={o.metric} color={o.color} icon missing={o.missing} />
              </g>
            </g>
          </g>
        ))}

        {comXY && trueCom && (
          <g
            className="pin-link"
            role="button"
            tabIndex={0}
            aria-label={`${comLabel}: show details`}
            aria-expanded={capitalPinPopup ? comOpen === 'primary' : undefined}
            // Keep the map from capturing the pointer, which would swallow the click.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (!capitalPinPopup) {
                onCapitalPin?.()
                return
              }
              setComOpen((open) => (open === 'primary' ? null : 'primary'))
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                if (!capitalPinPopup) {
                  onCapitalPin?.()
                  return
                }
                setComOpen((open) => (open === 'primary' ? null : 'primary'))
              }
            }}
          >
            <g transform={`translate(${comXY.x} ${comXY.y}) ${pinScale}`}>
              <g className="pin pin-com">
                <circle r="14" className="pin-hit" />
                <ComMark metric={comMetric} color={comColor} />
              </g>
            </g>
          </g>
        )}
      </svg>

      {capitalPinPopup && comOpen === 'primary' && trueCom && comXY && svgSize && (
        <ComPopup
          point={trueCom}
          placeName={placeName}
          title={comLabel}
          capital={comMetric === 'capital'}
          population={capitalPopulation}
          location={capitalLocation}
          {...toBoard(svgSize, view, comXY.x, comXY.y)}
          onClose={() => setComOpen(null)}
        />
      )}
      {openOverlay && svgSize && (
        <ComPopup
          point={openOverlay.point}
          placeName={placeName}
          title={
            openOverlay.missing
              ? `${openOverlay.label}: no data`
              : openOverlay.metric === 'capital'
                ? openOverlay.label
                : `${openOverlay.label} center of mass`
          }
          capital={openOverlay.metric === 'capital' && !openOverlay.missing}
          population={openOverlay.population}
          location={openOverlay.location}
          missingMessage={openOverlay.missing ? openOverlay.missingMessage : undefined}
          {...toBoard(svgSize, view, openOverlay.xy.x, openOverlay.xy.y)}
          onClose={() => setComOpen(null)}
        />
      )}

      <div className="map-zoom">
        <button type="button" aria-label="Zoom in" title="Zoom in (or scroll / pinch)" onClick={() => zoomBy(2)}>
          +
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={view.k <= 1}
          onClick={() => zoomBy(0.5)}
        >
          −
        </button>
        {view.k > 1 && (
          <button type="button" aria-label="Show whole territory" title="Show whole territory" onClick={() => setView(FULL_VIEW)}>
            ⤢
          </button>
        )}
      </div>
    </>
  )
}

export function HeatLegend({
  stops = HEAT_STOPS,
  low = 'Fewer people',
  high = 'More',
}: {
  stops?: readonly string[]
  low?: string
  high?: string
}) {
  return (
    <div className="legend" aria-hidden="true">
      <span>{low}</span>
      <span
        className="legend-bar"
        style={{ background: `linear-gradient(90deg, ${stops.join(', ')})` }}
      />
      <span>{high}</span>
    </div>
  )
}
