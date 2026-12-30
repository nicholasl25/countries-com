import { useEffect, useId, useRef, useState } from 'react'
import { api } from '../api'
import { routeHref, useRoute, type Route } from '../router'

/** Stay on Random or Catalog when changing year; never send Daily into the past. Time travel is CoM-only. */
function withYear(route: Route, year: number | null): Route {
  if (route.page === 'random' || route.page === 'play') {
    return {
      page: 'random',
      game: 'com',
      category: route.page === 'random' ? route.category : null,
      year,
      // Time travel is population-only.
      metric: 'population',
    }
  }
  if (route.page === 'catalog' || route.page === 'territory') {
    return { page: 'catalog', game: 'com', category: null, year }
  }
  return { page: 'catalog', game: 'com', category: null, year }
}

/**
 * GHS-POP (the present-day grid) is published every 5 years from 1975 through
 * 2030. Population for years outside that span is a coarser historical estimate.
 */
export const GHS_POP_FROM = 1975
export const GHS_POP_TO = 2030

export function populationIsApproximate(year: number): boolean {
  return year < GHS_POP_FROM || year > GHS_POP_TO
}

let yearsRequest: Promise<number[]> | null = null

/** Past years the catalog can travel to; fetched once and shared. */
function useTimeTravelYears(): number[] | null {
  const [years, setYears] = useState<number[] | null>(null)
  useEffect(() => {
    yearsRequest ??= api.getTimeTravelYears().catch(() => {
      yearsRequest = null
      return []
    })
    let live = true
    yearsRequest.then((y) => live && setYears(y))
    return () => {
      live = false
    }
  }, [])
  return years
}

function HistoryIcon() {
  return (
    <svg className="tt-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </svg>
  )
}

type PickerProps = {
  /** The year being viewed, or null in the present */
  year: number | null
  label: string
}

/**
 * A quiet button that opens a small year picker. Each year links to the
 * catalog as it was on 1 January of that year; "Today" returns to the present.
 */
export function TimeTravelPicker({ year, label }: PickerProps) {
  const route = useRoute()
  const years = useTimeTravelYears()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    const panel = panelRef.current
    if (!open || !years || !panel) return
    const target = panel.querySelector<HTMLElement>('[aria-current="true"]') ?? panel.querySelector<HTMLElement>('a')
    target?.focus()
  }, [open, years])

  return (
    <div className="tt-picker" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`tt-button${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <HistoryIcon />
        {label}
      </button>
      {open && (
        <div className="tt-panel" id={panelId} ref={panelRef} role="dialog" aria-label="Time travel">
          <p className="tt-panel-title">Travel back to 1 January…</p>
          {!years ? (
            <p className="tt-panel-note">Loading years…</p>
          ) : years.length === 0 ? (
            <p className="tt-panel-note">Time travel isn’t available right now.</p>
          ) : (
            <ul className="tt-years">
              {years.map((y) => (
                <li key={y}>
                  <a
                    className="tt-year"
                    href={routeHref(withYear(route, y))}
                    aria-current={y === year ? 'true' : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {y}
                  </a>
                </li>
              ))}
            </ul>
          )}
          <p className="tt-panel-note">
            That day’s borders and names, with that year’s population. Before {GHS_POP_FROM}, population is
            approximate. Use Back to present to leave.
          </p>
        </div>
      )}
    </div>
  )
}

/** Shown on every catalog page while time traveling, with the way back. */
export function TimeTravelBanner({ year }: { year: number }) {
  const route = useRoute()
  return (
    <section className="tt-banner rise" aria-label="Time travel">
      <p className="tt-banner-text">
        <HistoryIcon />
        <span>
          You’re in <strong>1 January {year}</strong>: borders, names and population as they were then.
          {populationIsApproximate(year) && (
            <span className="tt-banner-note"> Population figures are approximate.</span>
          )}
        </span>
      </p>
      <div className="tt-banner-actions">
        <TimeTravelPicker year={year} label="Change year" />
        <a className="tt-exit" href={routeHref(withYear(route, null))}>
          Back to present
        </a>
      </div>
    </section>
  )
}
