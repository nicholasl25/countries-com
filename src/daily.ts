import type { DailyGame, DailyKind } from './api'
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

/** Bands tuned to e^(−ln2 · (d/σ)²): 🎯 ≥95, 🟢 ≥80, 🟡 ≥50 (1σ), 🟠 ≥20. */
export function scoreEmoji(score: number): string {
  if (score >= 95) return '🎯'
  if (score >= 80) return '🟢'
  if (score >= 50) return '🟡'
  if (score >= 20) return '🟠'
  return '🔴'
}

/** Spoiler-free summary for pasting into messages. */
export function shareText(
  game: DailyGame,
  played: PlayedRound[],
  url: string,
  kind: DailyKind = 'com',
): string {
  const scores = played.map((r) => r.result.score)
  const possible = game.rounds.length * MAX_ROUND_SCORE
  const title = kind === 'capitals' ? 'Countries-Cap' : 'Countries-CoM.com'
  return [
    `${title} Day #${game.number}`,
    ...played.map(
      (r, i) => `Round #${i + 1}: ${formatPercent(r.result.score)} ${scoreEmoji(r.result.score)}`,
    ),
    `Total: ${totalScore(scores)}/${possible}`,
    url,
  ].join('\n')
}

const STORAGE_KEY = 'countries-com:daily'
const CAPITAL_STORAGE_KEY = 'countries-com:capitals-daily'

function storageKey(kind: DailyKind): string {
  return kind === 'capitals' ? CAPITAL_STORAGE_KEY : STORAGE_KEY
}
/** Bumped when the daily shape changes (e.g. 4 → 5 typed rounds). */
const PROGRESS_VERSION = 4

type SavedProgress = { date: string; played: PlayedRound[]; maxScore?: number; version?: number }

/** Rounds already played on `date`, so a reload doesn't reset (or replay) the day. */
export function loadProgress(date: string, kind: DailyKind = 'com'): PlayedRound[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(kind)) ?? 'null') as SavedProgress | null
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
export function saveProgress(date: string, played: PlayedRound[], kind: DailyKind = 'com') {
  try {
    localStorage.setItem(
      storageKey(kind),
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

/** Native share sheet when the browser has one; otherwise copy the same text. */
export async function shareScore(
  text: string,
  title: string,
): Promise<'shared' | 'copied' | 'aborted' | false> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'aborted'
    }
  }
  return (await copyText(text)) ? 'copied' : false
}
