import { scoreFill } from '../daily'
import { EMBLEM_COM as TRUE_COM, EMBLEM_GUESS as GUESS_PT, EMBLEM_PATH_D, EMBLEM_RINGS as RING_RADII } from '../emblem'
import { drawMetricBadge } from './reelIcons'

/** Duration of the animated game-promo end card appended after the final year hold. */
export const END_CARD_MS = 3200
/** Duration of the smooth fade-in from the final map frame into the end card. */
export const END_CARD_FADE_MS = 360

const INK = '#000000'
const INK_SOFT = '#555555'
const PAPER = '#ffffff'
const MIST = '#f2f2f2'
const LAND = '#1d5fd1'
const COM = '#ff4d1a'

const FONT_BRAND = 'Fraunces, "Times New Roman", serif'
const FONT_BODY = 'Figtree, "Segoe UI", sans-serif'

const RING_DASHES: number[][] = [[], [1.1, 0.9], [0.35, 0.9]]
const DEMO_SCORE = 92
const CHIP_SCORES = [86, 94, 72, 92]

let cachedEmblem: Path2D | null = null
function emblemPath(): Path2D {
  if (!cachedEmblem) cachedEmblem = new Path2D(EMBLEM_PATH_D)
  return cachedEmblem
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

function segment(ms: number, start: number, end: number): number {
  if (end <= start) return ms >= end ? 1 : 0
  return clamp01((ms - start) / (end - start))
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3
}

function easeOutBack(t: number, overshoot = 1.7): number {
  const u = t - 1
  return 1 + (overshoot + 1) * u ** 3 + overshoot * u ** 2
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2
}

function drawWordmark(ctx: CanvasRenderingContext2D, cx: number, y: number, size: number) {
  ctx.save()
  ctx.font = `600 ${size}px ${FONT_BRAND}`
  ctx.textBaseline = 'alphabetic'
  const left = 'Countries'
  const right = 'CoM'
  const leftW = ctx.measureText(left).width
  const dashW = ctx.measureText('-').width
  const rightW = ctx.measureText(right).width
  const x0 = cx - (leftW + dashW + rightW) / 2
  ctx.textAlign = 'left'
  ctx.fillStyle = INK
  ctx.fillText(left, x0, y)
  ctx.fillStyle = COM
  ctx.fillText('-', x0 + leftW, y)
  ctx.fillStyle = INK
  ctx.fillText(right, x0 + leftW + dashW, y)
  ctx.restore()
}

function drawMiniBoard(
  ctx: CanvasRenderingContext2D,
  cx: number,
  top: number,
  w: number,
  h: number,
  ms: number,
  popIcon: HTMLImageElement | null,
) {
  const enter = easeOutCubic(segment(ms, 240, 600))
  if (enter <= 0) return

  const x = cx - w / 2
  const y = top + (1 - enter) * 28
  const shadowOffset = 8

  ctx.save()
  ctx.globalAlpha *= enter

  // Hard print-style offset shadow matching the site's rectilinear chrome.
  ctx.fillStyle = INK
  ctx.fillRect(x + shadowOffset, y + shadowOffset, w, h)

  // White map stage.
  ctx.fillStyle = PAPER
  ctx.fillRect(x, y, w, h)

  // Clipped interior.
  ctx.save()
  ctx.beginPath()
  ctx.rect(x, y, w, h)
  ctx.clip()

  // Faint cartographic grid inside the map board.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.045)'
  ctx.lineWidth = 1.5
  const step = 66
  for (let gx = x + step; gx < x + w; gx += step) {
    ctx.beginPath()
    ctx.moveTo(gx, y)
    ctx.lineTo(gx, y + h)
    ctx.stroke()
  }
  for (let gy = y + step; gy < y + h; gy += step) {
    ctx.beginPath()
    ctx.moveTo(x, gy)
    ctx.lineTo(x + w, gy)
    ctx.stroke()
  }

  // Fit the 32×32 Italy emblem neatly centered inside the board.
  const pad = 42
  const scale = Math.min((w - pad * 2) / 32, (h - pad * 2) / 32)
  const ox = x + (w - 32 * scale) / 2
  const oy = y + (h - 32 * scale) / 2 - 4
  const land = emblemPath()

  ctx.save()
  ctx.translate(ox, oy)
  ctx.scale(scale, scale)

  // Brand blue land fill + crisp black border.
  ctx.fillStyle = LAND
  ctx.fill(land)
  ctx.strokeStyle = INK
  ctx.lineWidth = 2.6 / scale
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.stroke(land)

  // Expanding concentric σ-rings (black outside land, white clipped inside land).
  RING_RADII.forEach((r, i) => {
    const rt = easeOutCubic(segment(ms, 1020 + i * 90, 1460 + i * 90))
    if (rt <= 0) return
    const curR = r * rt
    ctx.save()
    ctx.globalAlpha *= clamp01(rt * 1.4)
    ctx.setLineDash(RING_DASHES[i])
    ctx.lineWidth = 1.6 / scale
    ctx.strokeStyle = INK
    ctx.beginPath()
    ctx.arc(TRUE_COM.x, TRUE_COM.y, curR, 0, Math.PI * 2)
    ctx.stroke()

    ctx.clip(land)
    ctx.strokeStyle = PAPER
    ctx.stroke()
    ctx.restore()
  })

  ctx.restore() // end emblem space

  // Pixel-space coordinates for crisp markers and strokes (avoids scaled Math.max(1, ...) stroke).
  const comX = ox + TRUE_COM.x * scale
  const comY = oy + TRUE_COM.y * scale
  const guessX = ox + GUESS_PT.x * scale
  const guessY = oy + GUESS_PT.y * scale

  // Dashed distance line from guess X to true CoM.
  const lineT = easeOutCubic(segment(ms, 860, 1140))
  if (lineT > 0) {
    const lx = guessX + (comX - guessX) * lineT
    const ly = guessY + (comY - guessY) * lineT
    ctx.save()
    ctx.lineCap = 'round'
    ctx.setLineDash([8, 7])
    ctx.strokeStyle = PAPER
    ctx.lineWidth = 5.5
    ctx.beginPath()
    ctx.moveTo(guessX, guessY)
    ctx.lineTo(lx, ly)
    ctx.stroke()
    ctx.strokeStyle = INK
    ctx.lineWidth = 2.6
    ctx.stroke()
    ctx.restore()
  }

  // Guess X tap ripple.
  const rippleT = segment(ms, 560, 1040)
  if (rippleT > 0 && rippleT < 1) {
    const rr = 8 + easeOutCubic(rippleT) * 40
    ctx.save()
    ctx.globalAlpha *= (1 - rippleT) * 0.42
    ctx.strokeStyle = INK
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(guessX, guessY, rr, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  // Guess X marker (white halo + black X, matching `.guess-x`).
  const guessT = segment(ms, 540, 800)
  if (guessT > 0) {
    const s = 1 + (1 - easeOutBack(guessT, 1.5)) * 0.75
    const arm = 10
    ctx.save()
    ctx.translate(guessX, guessY)
    ctx.scale(s, s)
    ctx.globalAlpha *= clamp01(guessT * 2.5)
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(-arm, -arm)
    ctx.lineTo(arm, arm)
    ctx.moveTo(arm, -arm)
    ctx.lineTo(-arm, arm)
    ctx.strokeStyle = PAPER
    ctx.lineWidth = 8
    ctx.stroke()
    ctx.strokeStyle = INK
    ctx.lineWidth = 4
    ctx.stroke()
    ctx.restore()
  }

  // Ambient pulse around the settled true CoM pin.
  if (ms > 1250) {
    const cycle = ((ms - 1250) % 1300) / 1300
    const pr = 18 + easeOutCubic(cycle) * 44
    ctx.save()
    ctx.globalAlpha *= (1 - cycle) * 0.65
    ctx.strokeStyle = COM
    ctx.lineWidth = 3.5
    ctx.beginPath()
    ctx.arc(comX, comY, pr, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }

  // True CoM badge (pop-in with overshoot).
  const comT = segment(ms, 1040, 1340)
  if (comT > 0) {
    const s = Math.max(0, easeOutBack(comT, 1.8))
    ctx.save()
    ctx.translate(comX, comY)
    ctx.scale(s, s)
    if (popIcon) {
      drawMetricBadge(ctx, 0, 0, 20, popIcon, INK)
    } else {
      ctx.beginPath()
      ctx.arc(0, 0, 12, 0, Math.PI * 2)
      ctx.fillStyle = COM
      ctx.fill()
      ctx.lineWidth = 3.5
      ctx.strokeStyle = PAPER
      ctx.stroke()
    }
    ctx.restore()
  }

  // Mini score pill in the bottom-left corner (matching `drawBoardSummary`).
  const scoreT = easeOutCubic(segment(ms, 1220, 1540))
  if (scoreT > 0) {
    const countT = easeOutCubic(segment(ms, 1260, 1620))
    const shown = Math.round(DEMO_SCORE * countT)
    const label = 'Score'
    const value = `${shown}%`
    ctx.save()
    ctx.globalAlpha *= scoreT
    ctx.font = `500 22px ${FONT_BODY}`
    const kw = ctx.measureText(label).width
    ctx.font = `600 26px ${FONT_BODY}`
    const vw = ctx.measureText('100%').width
    const bw = 18 * 2 + kw + 14 + vw
    const bh = 48
    const bx = x + 18
    const by = y + h - 18 - bh + (1 - scoreT) * 10
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)'
    ctx.fillRect(bx, by, bw, bh)
    ctx.strokeStyle = INK
    ctx.lineWidth = 2.5
    ctx.strokeRect(bx + 1.25, by + 1.25, bw - 2.5, bh - 2.5)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.font = `500 22px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText(label, bx + 18, by + bh / 2)
    ctx.textAlign = 'right'
    ctx.font = `600 26px ${FONT_BODY}`
    ctx.fillStyle = LAND
    ctx.fillText(value, bx + bw - 18, by + bh / 2)
    ctx.restore()
  }

  ctx.restore() // end clip

  // Crisp 3px black outer frame.
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3)

  ctx.restore()
}

function drawCtaButton(
  ctx: CanvasRenderingContext2D,
  cx: number,
  top: number,
  w: number,
  h: number,
  ms: number,
) {
  const enter = easeOutCubic(segment(ms, 860, 1240))
  if (enter <= 0) return

  const scale = 0.94 + enter * 0.06
  const x = cx - w / 2
  const y = top + (1 - enter) * 20
  const shadow = 6

  ctx.save()
  ctx.globalAlpha *= enter
  ctx.translate(cx, y + h / 2)
  ctx.scale(scale, scale)
  ctx.translate(-cx, -(y + h / 2))

  // Hard black offset shadow.
  ctx.fillStyle = INK
  ctx.fillRect(x + shadow, y + shadow, w, h)

  // Brand blue rectilinear fill.
  ctx.fillStyle = LAND
  ctx.fillRect(x, y, w, h)

  // Subtle diagonal shine sweep once settled.
  const shineT = easeInOutCubic(segment(ms, 1620, 2240))
  if (shineT > 0 && shineT < 1) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    const bandW = 110
    const sx = x - bandW + (w + bandW * 2 + 80) * shineT
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
    ctx.beginPath()
    ctx.moveTo(sx, y)
    ctx.lineTo(sx + bandW, y)
    ctx.lineTo(sx + bandW - 44, y + h)
    ctx.lineTo(sx - 44, y + h)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  // Crisp black border.
  ctx.strokeStyle = INK
  ctx.lineWidth = 3
  ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3)

  // URL label + gently animated arrow.
  const url = 'countries-com.com'
  const arrow = '→'
  const nudge = ms > 1240 ? Math.sin(((ms - 1240) / 900) * Math.PI * 2) * 5 : 0
  ctx.font = `600 44px ${FONT_BODY}`
  ctx.textBaseline = 'middle'
  ctx.fillStyle = PAPER
  const urlW = ctx.measureText(url).width
  const arrowW = ctx.measureText(arrow).width
  const gap = 18
  const tx = cx - (urlW + gap + arrowW) / 2
  ctx.textAlign = 'left'
  ctx.fillText(url, tx, y + h / 2 + 1)
  ctx.fillText(arrow, tx + urlW + gap + nudge, y + h / 2 + 1)

  ctx.restore()
}

function drawRoundChips(ctx: CanvasRenderingContext2D, cx: number, y: number, ms: number) {
  const count = 5
  const size = 28
  const gap = 14
  const total = count * size + (count - 1) * gap
  const x0 = cx - total / 2

  for (let i = 0; i < count; i++) {
    const t = easeOutBack(segment(ms, 1120 + i * 85, 1380 + i * 85), 1.4)
    if (t <= 0) continue
    const chipX = x0 + i * (size + gap) + size / 2
    const chipY = y + size / 2
    const isNext = i === count - 1

    ctx.save()
    ctx.translate(chipX, chipY)
    ctx.scale(t, t)
    ctx.fillStyle = isNext ? PAPER : scoreFill(CHIP_SCORES[i])
    ctx.fillRect(-size / 2, -size / 2, size, size)
    ctx.strokeStyle = isNext ? COM : INK
    ctx.lineWidth = 2.5
    ctx.strokeRect(-size / 2 + 1.25, -size / 2 + 1.25, size - 2.5, size - 2.5)
    if (isNext) {
      ctx.font = `600 18px ${FONT_BODY}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = INK
      ctx.fillText('?', 0, 1)
    }
    ctx.restore()
  }
}

export function drawEndCard(
  ctx: CanvasRenderingContext2D,
  opts: {
    width: number
    height: number
    elapsedMs: number
    popIcon: HTMLImageElement | null
  },
) {
  const { width, height, elapsedMs: ms, popIcon } = opts
  const fade = easeOutCubic(segment(ms, 0, END_CARD_FADE_MS))
  if (fade <= 0) return

  const cx = width / 2

  ctx.save()
  ctx.globalAlpha = fade

  // Match the reel's paper/mist wash so the cut feels cohesive.
  const bg = ctx.createLinearGradient(0, 0, 0, height)
  bg.addColorStop(0, MIST)
  bg.addColorStop(0.35, PAPER)
  bg.addColorStop(1, MIST)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)

  // Subtle background map grid.
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.04)'
  ctx.lineWidth = 1.5
  const grid = 120
  for (let gx = grid / 2; gx < width; gx += grid) {
    ctx.beginPath()
    ctx.moveTo(gx, 0)
    ctx.lineTo(gx, height)
    ctx.stroke()
  }
  for (let gy = grid / 2; gy < height; gy += grid) {
    ctx.beginPath()
    ctx.moveTo(0, gy)
    ctx.lineTo(width, gy)
    ctx.stroke()
  }

  // Brand wordmark (centered in the YouTube Shorts safe zone).
  const brandT = easeOutCubic(segment(ms, 120, 480))
  if (brandT > 0) {
    ctx.save()
    ctx.globalAlpha *= brandT
    drawWordmark(ctx, cx, 428 + (1 - brandT) * 22, 92)
    ctx.restore()
  }

  // Expanding orange accent rule.
  const ruleT = easeOutCubic(segment(ms, 280, 560))
  if (ruleT > 0) {
    const rw = 68 * ruleT
    ctx.fillStyle = COM
    ctx.fillRect(cx - rw / 2, 472, rw, 5)
  }

  // Animated 4:3 mini-game map board.
  drawMiniBoard(ctx, cx, 536, 660, 495, ms, popIcon)

  // Headline: "Play the Daily Game".
  const headT = easeOutCubic(segment(ms, 560, 900))
  if (headT > 0) {
    ctx.save()
    ctx.globalAlpha *= headT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.font = `600 66px ${FONT_BRAND}`
    ctx.fillStyle = INK
    ctx.fillText('Play the Daily Game', cx, 1154 + (1 - headT) * 22)
    ctx.restore()
  }

  // Subtitle.
  const subT = easeOutCubic(segment(ms, 700, 1040))
  if (subT > 0) {
    ctx.save()
    ctx.globalAlpha *= subT
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.font = `500 29px ${FONT_BODY}`
    ctx.fillStyle = INK_SOFT
    ctx.fillText('Guess the population center of mass · 5 rounds a day', cx, 1218 + (1 - subT) * 16)
    ctx.restore()
  }

  // Primary URL CTA button.
  drawCtaButton(ctx, cx, 1278, 660, 102, ms)

  // 5-round daily progress chips (4 scored + 1 awaiting the viewer).
  drawRoundChips(ctx, cx, 1438, ms)

  ctx.restore()
}
