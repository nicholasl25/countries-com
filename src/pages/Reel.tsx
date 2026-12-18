import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  api,
  type DensityGrid,
  type MetricId,
  type MetricCom,
  type ReelCatalogEntry,
  type ReelTimeline,
} from '../api'
import { CatalogHeatPicker, CatalogMetricControls } from '../components/MetricPicker'
import { ReelPlayer } from '../components/ReelPlayer'
import { METRIC_ORDER, METRICS } from '../metrics'
import type { ReelOverlayCom } from '../reelIcons'
import { navigate } from '../router'

type Props = {
  id: string | null
  autoRecord?: boolean
}

function yearParam(name: string): number | null {
  const value = Number(new URLSearchParams(window.location.search).get(name))
  return Number.isFinite(value) && value >= 1000 ? value : null
}

async function saveRecording(blob: Blob, filename: string): Promise<string | null> {
  const body = new FormData()
  body.append('file', blob, filename)
  const res = await fetch('/api/reel/save', { method: 'POST', body })
  if (!res.ok) return null
  const data = (await res.json()) as { path?: string }
  return data.path ?? null
}

/** Lowercase without accents, so "quebec" finds "Québec". */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

/** Same ranking idea as the catalog search. */
function searchTerritories(territories: ReelCatalogEntry[], query: string): ReelCatalogEntry[] {
  const q = normalize(query.trim())
  if (!q) return territories
  const rankName = (text: string) => {
    const name = normalize(text)
    if (name.startsWith(q)) return 0
    if (name.split(/[\s-]+/).some((word) => word.startsWith(q))) return 1
    if (name.includes(q)) return 2
    return -1
  }
  const rank = (t: ReelCatalogEntry) => {
    const ranks = [t.name, t.modernName, t.id.replace(/-/g, ' ')]
      .flatMap((n) => (n ? [rankName(n)] : []))
      .filter((r) => r >= 0)
    if (ranks.length) return Math.min(...ranks)
    return -1
  }
  return territories
    .map((t) => ({ t, r: rank(t) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r || a.t.name.localeCompare(b.t.name))
    .map(({ t }) => t)
}

/**
 * Local-only CoM migration reel studio. Gated by `import.meta.env.DEV` in App —
 * production builds never mount this page.
 */
export function Reel({ id, autoRecord = false }: Props) {
  const [catalog, setCatalog] = useState<ReelCatalogEntry[] | null>(null)
  const [timeline, setTimeline] = useState<ReelTimeline | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [fromYear, setFromYear] = useState<number | null>(yearParam('from'))
  const [toYear, setToYear] = useState<number | null>(yearParam('to'))
  const [lastExport, setLastExport] = useState<string | null>(null)
  const [savedPath, setSavedPath] = useState<string | null>(null)

  const [available, setAvailable] = useState<MetricId[]>(['population'])
  const [heatMetric, setHeatMetric] = useState<MetricId>('population')
  const [visibleComs, setVisibleComs] = useState<Set<MetricId>>(() => new Set(['population']))
  const [coms, setComs] = useState<Partial<Record<MetricId, MetricCom>> | null>(null)
  const [heatDensity, setHeatDensity] = useState<DensityGrid[] | null>(null)
  const [overlayDensity, setOverlayDensity] = useState<Partial<Record<MetricId, DensityGrid[]>>>({})

  useEffect(() => {
    let live = true
    api
      .listReels(5)
      .then((r) => {
        if (live) setCatalog(r.territories)
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : 'Could not load reel catalog.')
      })
    api
      .getMetrics()
      .then((list) => {
        if (live) setAvailable(list.map((m) => m.id as MetricId))
      })
      .catch(() => {
        if (live) setAvailable(['population'])
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!id) {
      setTimeline(null)
      return
    }
    let live = true
    setError(null)
    setTimeline(null)
    api
      .getReel(id)
      .then((t) => {
        if (live) setTimeline(t)
      })
      .catch((err: unknown) => {
        if (!live) return
        setTimeline(null)
        setError(err instanceof Error ? err.message : 'Could not load timeline.')
      })
    return () => {
      live = false
    }
  }, [id])

  useEffect(() => {
    setFromYear(yearParam('from'))
    setToYear(yearParam('to'))
    setLastExport(null)
    setSavedPath(null)
  }, [id])

  // Present-day CoMs for overlay toggles (forest / lights / cows).
  useEffect(() => {
    if (!id) {
      setComs(null)
      setOverlayDensity({})
      return
    }
    let live = true
    api
      .getCatalogDetail(id)
      .then((d) => {
        if (!live) return
        setComs(d.coms)
        if (d.coms) {
          const withData = METRIC_ORDER.filter((m) => d.coms?.[m])
          setAvailable((prev) => Array.from(new Set([...prev, ...withData])))
          setVisibleComs((prev) => {
            const next = new Set([...prev].filter((m) => m === 'population' || d.coms?.[m]))
            if (next.size === 0) next.add('population')
            return next
          })
        }
      })
      .catch(() => {
        if (live) {
          setComs(null)
          setOverlayDensity({})
        }
      })
    return () => {
      live = false
    }
  }, [id])

  // Present-day grids so overlay CoMs can be clipped to each historical border.
  useEffect(() => {
    if (!id || !coms) {
      setOverlayDensity({})
      return
    }
    const metrics = METRIC_ORDER.filter((m) => m !== 'population' && coms[m])
    if (!metrics.length) {
      setOverlayDensity({})
      return
    }
    let live = true
    Promise.all(metrics.map((m) => api.getCatalogDensity(id, m).then((r) => [m, r.density] as const)))
      .then((entries) => {
        if (live) setOverlayDensity(Object.fromEntries(entries))
      })
      .catch(() => {
        if (live) setOverlayDensity({})
      })
    return () => {
      live = false
    }
  }, [id, coms])

  // Non-population heat maps are present-day only.
  useEffect(() => {
    if (!id || heatMetric === 'population') {
      setHeatDensity(null)
      return
    }
    let live = true
    api
      .getCatalogDensity(id, heatMetric)
      .then((r) => {
        if (live) setHeatDensity(r.density)
      })
      .catch(() => {
        if (live) setHeatDensity([])
      })
    return () => {
      live = false
    }
  }, [id, heatMetric])

  const frameYears = timeline?.id === id ? timeline.frames.map((f) => f.year) : []
  const startYear = fromYear ?? frameYears[0] ?? null
  const endYear = toYear ?? frameYears[frameYears.length - 1] ?? null
  const activeTimeline = useMemo(() => {
    if (!id || !timeline || timeline.id !== id || startYear == null || endYear == null) return null
    const lo = Math.min(startYear, endYear)
    const hi = Math.max(startYear, endYear)
    const frames = timeline.frames.filter((f) => f.year >= lo && f.year <= hi)
    if (frames.length < 2) return null
    return {
      ...timeline,
      frames,
      fromYear: frames[0].year,
      toYear: frames[frames.length - 1].year,
    }
  }, [id, timeline, startYear, endYear])

  const overlays = useMemo<ReelOverlayCom[]>(() => {
    if (!coms) return []
    const out: ReelOverlayCom[] = []
    for (const m of METRIC_ORDER) {
      if (m === 'population') continue
      const c = coms[m]
      if (!c) continue
      out.push({
        id: m,
        label: METRICS[m].label,
        comColor: METRICS[m].comColor,
        trueCom: c.trueCom,
        density: overlayDensity[m] ?? null,
      })
    }
    return out
  }, [coms, overlayDensity])

  const missing = useMemo(() => {
    if (!coms) return new Set<MetricId>()
    return new Set(METRIC_ORDER.filter((m) => coms[m] === null))
  }, [coms])

  const heatAvailable = useMemo(() => {
    // Population always (historical). Other heats only when this territory has data.
    return METRIC_ORDER.filter((m) => m === 'population' || (coms && coms[m]))
  }, [coms])

  const filtered = useMemo(() => {
    if (!catalog) return []
    return searchTerritories(catalog, query)
  }, [catalog, query])

  function toggleCom(metric: MetricId) {
    if (missing.has(metric)) return
    setVisibleComs((prev) => {
      const next = new Set(prev)
      if (next.has(metric)) {
        if (next.size === 1) return next // keep at least one
        next.delete(metric)
      } else {
        next.add(metric)
      }
      return next
    })
  }

  function openFirstMatch(event?: FormEvent | KeyboardEvent) {
    event?.preventDefault()
    const first = filtered[0]
    if (first) navigate({ page: 'reel', id: first.id })
  }

  // Remount only when heat data changes; CoM toggles update live via layers prop.
  const heatMountKey = `${heatMetric}-${heatDensity?.length ?? 0}`

  return (
    <section className="reel-page rise">
      <header className="reel-header">
        <p className="reel-kicker">Local only · not in web deploy</p>
        <h1 className="reel-title">CoM migration reel</h1>
        <p className="reel-lede">
          Heat map + center-of-mass path across decades. Record a 9:16 Short, then post with{' '}
          <code>pipeline/scripts/post_reel.py</code>.
        </p>
      </header>

      <div className="reel-layout">
        <aside className="reel-options">
          <div className="reel-opt-row reel-opt-territory">
            <form className="reel-search" onSubmit={openFirstMatch}>
              <label htmlFor="reel-territory-search">Territory</label>
              <input
                id="reel-territory-search"
                type="search"
                value={query}
                placeholder="Search France, Brazil…"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') openFirstMatch(e)
                }}
              />
            </form>
            <div className="reel-list-wrap">
              {!catalog ? (
                <p className="muted">Loading catalog…</p>
              ) : filtered.length === 0 ? (
                <p className="muted">No matches for “{query.trim()}”.</p>
              ) : (
                <ul className="reel-list">
                  {filtered.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        className={`reel-pick${id === t.id ? ' is-active' : ''}`}
                        onClick={() => navigate({ page: 'reel', id: t.id })}
                      >
                        <span className="reel-pick-name">
                          {t.modernName ? `${t.name} → ${t.modernName}` : t.name}
                        </span>
                        <span className="reel-pick-meta">
                          {t.fromYear}–{t.toYear}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="reel-opt-row reel-opt-layers">
            <div className="reel-opt-field reel-opt-years">
              <span className="reel-opt-label">Years</span>
              <div className="reel-year-range">
                <label>
                  <span className="visually-hidden">Start year</span>
                  <select
                    value={startYear ?? ''}
                    disabled={!frameYears.length}
                    onChange={(e) => setFromYear(Number(e.target.value))}
                  >
                    {frameYears.map((y) => (
                      <option key={`from-${y}`} value={y} disabled={endYear != null && y > endYear}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="reel-year-sep">→</span>
                <label>
                  <span className="visually-hidden">End year</span>
                  <select
                    value={endYear ?? ''}
                    disabled={!frameYears.length}
                    onChange={(e) => setToYear(Number(e.target.value))}
                  >
                    {frameYears.map((y) => (
                      <option key={`to-${y}`} value={y} disabled={startYear != null && y < startYear}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
            <div className="reel-opt-field reel-opt-coms">
              <CatalogMetricControls
                available={available}
                visible={visibleComs}
                onToggle={toggleCom}
                missing={missing}
                disableMissing
              />
            </div>
          </div>

          {heatMetric !== 'population' && (
            <p className="reel-layers-note">
              Forest / lights / cows heat is present-day (static under the year scrub).
            </p>
          )}

          {lastExport && (
            <p className="reel-export-hint">
              {savedPath ? (
                <>
                  Saved to <code>{savedPath}</code>
                </>
              ) : (
                <>
                  Downloaded <code>{lastExport}</code> — move it to <code>recordings/raw/</code>
                </>
              )}
              <br />
              Post with:
              <br />
              <code>npm run reel:post -- --file recordings/raw/{lastExport} --yes</code>
            </p>
          )}
        </aside>

        <div className="reel-main">
          {error && <p className="error">{error}</p>}
          {!id && !error && <p className="muted">Pick a territory to preview the reel.</p>}
          {id && timeline?.id === id && startYear != null && endYear != null && !activeTimeline && !error && (
            <p className="muted">Pick a wider year range (need at least two frames).</p>
          )}
          {id && (!timeline || timeline.id !== id) && !error && <p className="muted">Loading {id}…</p>}
          {activeTimeline && (
            <ReelPlayer
              key={`${activeTimeline.id}-${activeTimeline.fromYear}-${activeTimeline.toYear}-${heatMountKey}`}
              timeline={activeTimeline}
              layers={{
                heatMetric,
                heatDensity: heatMetric === 'population' ? null : heatDensity,
                visibleComs: [...visibleComs],
                overlays,
              }}
              autoRecord={autoRecord}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const path = await saveRecording(blob, filename)
                  if (path) {
                    setSavedPath(path)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
              mapHud={
                <CatalogHeatPicker
                  available={heatAvailable}
                  value={heatMetric}
                  onChange={(m) => {
                    setHeatMetric(m)
                    setVisibleComs((prev) => new Set(prev).add(m))
                  }}
                />
              }
            />
          )}
        </div>
      </div>
    </section>
  )
}
