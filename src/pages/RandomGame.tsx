import { Fragment, useEffect, useState } from 'react'
import type { DailyKind, MetricId } from '../api'
import { api, type Territory } from '../api'
import { GameVersionLink } from '../components/GameVersionSwitch'
import { GuessRound, type PlayedRound } from '../components/GuessRound'
import { MetricPicker } from '../components/MetricPicker'
import { regionForCategory } from '../regions'
import { navigate, routeHref, type Route } from '../router'

type Mode = { label: string; route: string | null; category?: string; past?: boolean }

/**
 * The Random page's pools. `route` is the `?c=` value (null is the default
 * pool); `category` is what's sent to the API (undefined = every territory).
 * `past: false` hides the mode while time traveling (no US states etc. then).
 */
const MODE_GROUPS: { label?: string; modes: Mode[] }[] = [
  {
    modes: [
      { label: 'Countries (Top 100)', route: null, category: '100 Largest Countries' },
      { label: 'Countries (All)', route: 'Countries', category: 'Countries' },
      { label: 'U.S. States', route: 'US States', category: 'US States', past: false },
      { label: 'Canadian Provinces', route: 'Canadian Provinces', category: 'Canadian Provinces', past: false },
      { label: 'U.K. Nations', route: 'UK Nations', category: 'UK Nations', past: false },
      { label: 'Continents', route: 'Continents', category: 'Continents' },
      { label: 'All', route: 'all' },
    ],
  },
  {
    label: 'Countries by continent',
    modes: ['Africa', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'].map((c) => ({
      label: c,
      route: c,
      category: c,
    })),
  },
]
const MODES = MODE_GROUPS.flatMap((g) => g.modes)

type Props = {
  /** Which game owns this practice round. */
  game: DailyKind
  /** Play this territory first instead of a random one. */
  territoryId?: string
  /** A mode's `route` value, or a catalog category to pick from. */
  category?: string | null
  /** Time travel: play from that year's catalog; null is the present. */
  year?: number | null
  /** Present-day CoM metric; ignored while time traveling. */
  metric?: MetricId
  /** Metrics the server has answers for. */
  availableMetrics?: MetricId[]
}

export function RandomGame({
  game,
  territoryId,
  category = null,
  year = null,
  metric = 'population',
  availableMetrics = ['population'],
}: Props) {
  const [territory, setTerritory] = useState<Territory | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [played, setPlayed] = useState<PlayedRound | null>(null)

  const activeMetric = year ? 'population' : metric
  const modes = (year ? MODES.filter((m) => m.past !== false) : MODES).filter(
    (m) => activeMetric !== 'capital' || m.category !== 'Continents',
  )
  const mode = territoryId ? undefined : modes.find((m) => m.route === category)
  // Not one of the modes: a catalog category, e.g. from a region's "Play random".
  const catalogCategory = !territoryId && !mode ? category : null
  const route: Route = territoryId
    ? { page: 'play', game, id: territoryId, year, metric: activeMetric }
    : { page: 'random', game, category, year, metric: activeMetric }
  // Open the territory on screen. Before it loads, fall back to the catalog list.
  const catalogId = territoryId ?? territory?.id ?? null
  const catalogGroup = category && regionForCategory(category) ? category : null
  const catalogHref = catalogId
    ? routeHref({
        page: 'territory',
        game,
        id: catalogId,
        category: territoryId ? null : catalogGroup,
        year,
      })
    : routeHref({
        page: 'catalog',
        game,
        category: catalogGroup,
        year,
      })

  function loadTerritory(id?: string) {
    setError(null)
    setPlayed(null)
    setTerritory(null)
    const query = id
      ? { id, year, metric: activeMetric }
      : {
          // Present-only pools (US States…) aren't available in the past.
          category:
            activeMetric === 'capital' && (mode?.category === 'Continents' || catalogCategory === 'Continents')
              ? '100 Largest Countries'
              : (mode?.category ??
                (year && catalogCategory && !modes.some((m) => m.route === catalogCategory)
                  ? '100 Largest Countries'
                  : (catalogCategory ?? undefined))),
          year,
          metric: activeMetric,
        }
    api.getTerritory(query).then(setTerritory, (err: unknown) => {
      setError(err instanceof Error ? err.message : 'Something went wrong.')
    })
  }

  // Remounted (via `key`) whenever the route's territory, category, year or metric changes.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => loadTerritory(territoryId), [])

  function playAgain() {
    if (territoryId) navigate({ page: 'random', game, category: null, year, metric: activeMetric })
    else loadTerritory()
  }

  function setMetric(next: MetricId) {
    if (territoryId) navigate({ page: 'play', game, id: territoryId, year, metric: next })
    else navigate({ page: 'random', game, category, year, metric: next })
  }

  return (
    <>
      <GuessRound
        key={`${territory?.id}-${activeMetric}`}
        territory={territory}
        year={year}
        metric={activeMetric}
        loadError={error}
        onRetry={() => loadTerritory(territoryId)}
        header={
          <div className="game-toolbar">
            <label className="mode-picker">
              <span className="mode-picker-label">Random from</span>
              <select
                aria-label="Random from"
                value={mode ? String(modes.indexOf(mode)) : ''}
                onChange={(e) =>
                  navigate({
                    page: 'random',
                    game,
                    category: modes[Number(e.target.value)].route,
                    year,
                    metric: activeMetric,
                  })
                }
              >
                {!mode && (
                  <option value="" disabled>
                    {catalogCategory ? (regionForCategory(catalogCategory)?.title ?? catalogCategory) : 'Choose…'}
                  </option>
                )}
                {MODE_GROUPS.map((g, gi) => {
                  const groupModes = g.modes.filter((m) => modes.includes(m))
                  if (groupModes.length === 0) return null
                  const options = groupModes.map((m) => (
                    <option key={m.label} value={modes.indexOf(m)}>
                      {m.label}
                    </option>
                  ))
                  return g.label ? (
                    <optgroup key={g.label} label={g.label}>
                      {options}
                    </optgroup>
                  ) : (
                    <Fragment key={gi}>{options}</Fragment>
                  )
                })}
              </select>
            </label>
            {!year && availableMetrics.length > 1 && (
              <MetricPicker available={availableMetrics} value={activeMetric} onChange={setMetric} />
            )}
          </div>
        }
        played={played}
        onPlayed={setPlayed}
        action={
          <button type="button" className="btn btn-primary" onClick={playAgain}>
            Next ›
          </button>
        }
      />
      <div className="game-actions">
        <a className="btn btn-primary" href={catalogHref}>
          Open Catalog
        </a>
        <GameVersionLink route={route} />
      </div>
    </>
  )
}
