import type { DensityGrid, MetricId } from '../api'
import { METRICS } from '../metrics'

/** Lucide / lab stroke paths used to paint CoM badges onto the reel canvas. */
const ICON_NODES: Record<MetricId, { tag: 'path' | 'circle'; d?: string; cx?: number; cy?: number; r?: number }[]> = {
  population: [
    { tag: 'path', d: 'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2' },
    { tag: 'circle', cx: 12, cy: 7, r: 4 },
  ],
  forest: [
    {
      tag: 'path',
      d: 'm17 14 3 3.3a1 1 0 0 1-.7 1.7H4.7a1 1 0 0 1-.7-1.7L7 14h-.3a1 1 0 0 1-.7-1.7L9 9h-.2A1 1 0 0 1 8 7.3L12 3l4 4.3a1 1 0 0 1-.8 1.7H15l3 3.3a1 1 0 0 1-.7 1.7z',
    },
    { tag: 'path', d: 'M12 22v-3' },
  ],
  lights: [
    {
      tag: 'path',
      d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5',
    },
    { tag: 'path', d: 'M9 18h6' },
    { tag: 'path', d: 'M10 22h4' },
  ],
  cows: [
    {
      tag: 'path',
      d: 'M17.8 15.1a10 10 0 0 0 .9-7.1h.3c1.7 0 3-1.3 3-3V3h-3c-1.3 0-2.4.8-2.8 1.9a10 10 0 0 0-8.4 0C7.4 3.8 6.3 3 5 3H2v2c0 1.7 1.3 3 3 3h.3a10 10 0 0 0 .9 7.1',
    },
    { tag: 'path', d: 'M9 9.5v.5' },
    { tag: 'path', d: 'M15 9.5v.5' },
    { tag: 'path', d: 'M15 22a4 4 0 1 0-3-6.6A4 4 0 1 0 9 22Z' },
    { tag: 'path', d: 'M9 18h.01' },
    { tag: 'path', d: 'M15 18h.01' },
  ],
  capital: [
    { tag: 'path', d: 'M10 18v-7' },
    { tag: 'path', d: 'M14 18v-7' },
    { tag: 'path', d: 'M6 18v-7' },
    { tag: 'path', d: 'M18 18v-7' },
    { tag: 'path', d: 'M3 22h18' },
    { tag: 'path', d: 'M12 2 3 8h18z' },
  ],
}

function iconSvg(metric: MetricId, color: string, size = 64): string {
  const nodes = ICON_NODES[metric]
    .map((n) => {
      if (n.tag === 'circle') {
        return `<circle cx="${n.cx}" cy="${n.cy}" r="${n.r}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>`
      }
      return `<path d="${n.d}" fill="none" stroke="${color}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/>`
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${nodes}</svg>`
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load ${src.slice(0, 40)}`))
    img.src = src
  })
}

const iconCache = new Map<MetricId, Promise<HTMLImageElement>>()

export function metricIconImage(metric: MetricId): Promise<HTMLImageElement> {
  let p = iconCache.get(metric)
  if (!p) {
    const color = METRICS[metric].comColor
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(iconSvg(metric, color))}`
    p = loadImage(url)
    iconCache.set(metric, p)
  }
  return p
}

/** Catalog-style CoM badge: white disc + metric icon. */
export function drawMetricBadge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  icon: HTMLImageElement | null,
  stroke = '#111',
) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fillStyle = '#fff'
  ctx.fill()
  ctx.lineWidth = Math.max(1, radius * 0.12)
  ctx.strokeStyle = stroke
  ctx.stroke()
  if (icon) {
    const s = radius * 1.35
    ctx.drawImage(icon, x - s / 2, y - s / 2, s, s)
  }
}

export type ReelOverlayCom = {
  id: MetricId
  label: string
  comColor: string
  trueCom: { lat: number; lon: number }
  /** Present-day density, clipped per historical frame so the CoM can move. */
  density: DensityGrid[] | null
}
