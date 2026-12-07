import type { DailyGame } from './api'
import type { PlayedRound } from './components/GuessRound'

export const MAX_ROUND_SCORE = 100

/** Today in the player's time zone, as YYYY-MM-DD. */
export function localDate(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** e.g. "Nov 2" */
export function formatDay(date: string): string {
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

/** Round score as a percent, e.g. "92%". */
export function formatPercent(score: number): string {
  return `${score}%`
}

/** Fill for a scored round chip: black at 0% → brand blue at 100%. */
export function scoreFill(score: number): string {
  const t = Math.min(100, Math.max(0, score)) / 100
  return `rgb(${Math.round(0x1d * t)} ${Math.round(0x5f * t)} ${Math.round(0xd1 * t)})`
}

/** Sum of round scores (each 0–100). */
export function totalScore(scores: number[]): number {
  return scores.reduce((sum, s) => sum + s, 0)
}

/** Bands match the old 900/800/600/400 cutoffs on the 0–100 scale. */
export function scoreEmoji(score: number): string {
  if (score >= 90) return '🎯'
  if (score >= 80) return '🔵'
  if (score >= 60) return '🟢'
  if (score >= 40) return '🟡'
  if (score >= 20) return '🟠'
  return '🔴'
}

/** Spoiler-free summary for pasting into messages. */
export function shareText(game: DailyGame, played: PlayedRound[], url: string): string {
  const scores = played.map((r) => r.result.score)
  const possible = game.rounds.length * MAX_ROUND_SCORE
  return [
    // U+2024 looks like a period but is not one, so "Countries.CoM" is not detected as a link.
    `Countries\u2024CoM Day #${game.number}`,
    ...played.map(
      (r, i) => `Round #${i + 1}: ${formatPercent(r.result.score)} ${scoreEmoji(r.result.score)}`,
    ),
    `Total: ${totalScore(scores)}/${possible}`,
    url,
  ].join('\n')
}

const STORAGE_KEY = 'countries-com:daily'
/** Bumped when the daily shape changes (e.g. 4 → 5 typed rounds). */
const PROGRESS_VERSION = 2

type SavedProgress = { date: string; played: PlayedRound[]; maxScore?: number; version?: number }

/** Rounds already played on `date`, so a reload doesn't reset (or replay) the day. */
export function loadProgress(date: string): PlayedRound[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as SavedProgress | null
    if (saved?.date !== date || saved.version !== PROGRESS_VERSION) return []
    // Saves from before heat maps had one grid per part can't be drawn.
    if (!saved.played.every((r) => Array.isArray(r.result.density))) return []
    // Saves without `maxScore` were scored out of 1000.
    if (saved.maxScore === MAX_ROUND_SCORE) return saved.played
    return saved.played.map((r) => ({ ...r, result: { ...r.result, score: Math.ceil(r.result.score / 10) } }))
  } catch {
    return []
  }
}

/** Only the current day is kept. */
export function saveProgress(date: string, played: PlayedRound[]) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        date,
        played,
        maxScore: MAX_ROUND_SCORE,
        version: PROGRESS_VERSION,
      } satisfies SavedProgress),
    )
  } catch {
    // Storage full or disabled: progress just won't survive a reload.
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // The Clipboard API needs a secure context (e.g. not http://<LAN IP>).
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}
