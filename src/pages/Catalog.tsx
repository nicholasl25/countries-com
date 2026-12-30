import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, type Catalog as CatalogData, type CatalogEntry, type DailyKind, type WorldMap } from '../api'
import { RegionCard } from '../components/RegionCard'
import { TimeTravelPicker } from '../components/TimeTravel'
import { REGIONS, SECTIONS, regionForCategory } from '../regions'
import { routeHref } from '../router'

type Props = {
  /** Which game owns this catalog. Capitals stays in the present. */
  game: DailyKind
  /** Show this category's territories; null shows the region cards. */
  category: string | null
  /** Time travel: the catalog as it was on 1 January of this year; null is the present. */
  year: number | null
}

/** Lowercase without accents, so "quebec" finds "Québec". */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

/**
 * Name matches first (start of name, then start of a word, then anywhere),
 * then subtitle matches. Today's name counts as a name, so "benin" finds Dahomey.
 */
function search(territories: CatalogEntry[], query: string): CatalogEntry[] {
  const q = normalize(query.trim())
  const rankName = (text: string) => {
    const name = normalize(text)
    if (name.startsWith(q)) return 0
    if (name.split(/[\s-]+/).some((word) => word.startsWith(q))) return 1
    if (name.includes(q)) return 2
    return -1
  }
  const rank = (t: CatalogEntry) => {
    const ranks = [t.name, t.modernName].flatMap((n) => (n ? [rankName(n)] : [])).filter((r) => r >= 0)
    if (ranks.length) return Math.min(...ranks)
    if (normalize(t.region).includes(q)) return 3
    return -1
  }
  return territories
    .map((t) => ({ t, r: rank(t) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r || a.t.name.localeCompare(b.t.name))
    .map(({ t }) => t)
}

/** Shrinks only when a name still overflows after wrapping (e.g. one long word). */
function FitName({ name }: { name: string }) {
  const ref = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el?.parentElement) return
    function fit() {
      el!.style.fontSize = ''
      const overflow = el!.scrollWidth / el!.clientWidth
      if (overflow > 1.02) {
        // A little extra so rounding in scrollWidth never leaves the last letter clipped.
        el!.style.fontSize = `${(parseFloat(getComputedStyle(el!).fontSize) / overflow) * 0.96}px`
      }
    }
    fit()
    // The card's font may load after the first measurement.
    document.fonts.ready.then(fit, () => {})
    const observer = new ResizeObserver(fit)
    observer.observe(el.parentElement)
    return () => observer.disconnect()
  }, [name])

  return (
    <span ref={ref} className="catalog-name">
      {name}
    </span>
  )
}

type CardProps = { territory: CatalogEntry; category: string | null; year: number | null; game: DailyKind }

function TerritoryCard({ territory, category, year, game }: CardProps) {
  return (
    <a className="catalog-card" href={routeHref({ page: 'territory', game, id: territory.id, category, year })}>
      <FitName name={year ? `${territory.name} (${year})` : territory.name} />
      <span className="catalog-region">
        {territory.region}
        {territory.modernName && ` · now ${territory.modernName}`}
      </span>
    </a>
  )
}

/** In the past, today's map fills the gaps between that year's borders (unclaimed land, Antarctica…). */
function withPresentUnderlay(past: WorldMap, present: WorldMap | null): WorldMap {
  if (!present) return past
  return {
    ...past,
    features: [...present.features.map((f) => ({ ...f, properties: { name: null } })), ...past.features],
  }
}

export function Catalog({ game, category, year }: Props) {
  const [catalog, setCatalog] = useState<CatalogData | null>(null)
  const [world, setWorld] = useState<WorldMap | null>(null)
  const [presentWorld, setPresentWorld] = useState<WorldMap | null>(null)
  const [continents, setContinents] = useState<WorldMap | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    api
      .getCatalog(year)
      .then(setCatalog)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Something went wrong.'))
    // The previews are decoration; the catalog works without them.
    api.getWorld(year).then(setWorld, () => {})
    if (year) api.getWorld().then(setPresentWorld, () => {})
    api.getContinents().then(setContinents, () => {})
  }, [year])

  const preview = useMemo(() => (world && year ? withPresentUnderlay(world, presentWorld) : world), [world, presentWorld, year])

  const highlights = useMemo(
    () =>
      new Map(
        REGIONS.map((r) => [
          r.category,
          new Set(
            catalog?.territories
              .filter((t) => t.categories.includes(r.category))
              // Continents are drawn from their own outlines, named like the territory.
              .flatMap((t) => (r.category === 'Continents' ? [t.name] : t.mapName ? [t.mapName] : [])),
          ),
        ]),
      ),
    [catalog],
  )

  if (error) {
    return (
      <div className="state" role="alert">
        <p className="state-title">Couldn’t load the catalog</p>
        <p className="state-body">{error}</p>
      </div>
    )
  }

  if (!catalog) {
    return (
      <p className="state" role="status">
        Loading catalog…
      </p>
    )
  }

  const inCategory = (c: string) => catalog.territories.filter((t) => t.categories.includes(c))

  if (!category) {
    const results = query.trim() ? search(catalog.territories, query) : null
    // Past catalogs only have countries and continents.
    const regions = REGIONS.filter((r) => !year || inCategory(r.category).length > 0)
    return (
      <div className="catalog rise">
        <div className="catalog-toolbar">
          <input
            className="catalog-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={year ? `Search ${year}’s countries and continents…` : 'Search countries, states, provinces, continents…'}
            aria-label="Search the catalog"
            autoComplete="off"
            spellCheck={false}
          />
          {!year && game === 'com' && <TimeTravelPicker year={null} label="Time Travel?" />}
        </div>
        {results &&
          (results.length === 0 ? (
            <p className="state">No matches for “{query.trim()}”.</p>
          ) : (
            <ul className="catalog-grid">
              {results.map((t) => (
                <li key={t.id}>
                  <TerritoryCard territory={t} category={t.categories[0] ?? null} year={year} game={game} />
                </li>
              ))}
            </ul>
          ))}
        {!results &&
          SECTIONS.filter((section) => regions.some((r) => r.section === section)).map((section) => (
            <section key={section} className="catalog-section" aria-labelledby={`section-${section}`}>
              <h2 className="catalog-section-title" id={`section-${section}`}>
                {section}
              </h2>
              <div className="region-grid">
                {regions
                  .filter((r) => r.section === section)
                  .map((r) => (
                    <RegionCard
                      key={r.title}
                      region={r}
                      world={r.category === 'Continents' ? continents : preview}
                      count={inCategory(r.category).length}
                      highlight={highlights.get(r.category) ?? new Set()}
                      year={year}
                      game={game}
                    />
                  ))}
              </div>
            </section>
          ))}
      </div>
    )
  }

  const items = inCategory(category)
  const title = regionForCategory(category)?.title ?? category

  return (
    <div className="catalog rise">
      <div className="catalog-head">
        <a className="back-link" href={routeHref({ page: 'catalog', game, category: null, year })}>
          ← All regions
        </a>
        <h1 className="catalog-title">{year ? `${title} (${year})` : title}</h1>
        {items.length > 0 && !(game === 'capitals' && category === 'Continents') && (
          <a
            className="btn btn-primary"
            href={routeHref({
              page: 'random',
              game,
              category,
              year,
              metric: game === 'capitals' ? 'capital' : 'population',
            })}
          >
            Play random
          </a>
        )}
      </div>

      {items.length === 0 ? (
        <p className="state">Nothing here yet.</p>
      ) : (
        <ul className="catalog-grid">
          {items.map((t) => (
            <li key={t.id}>
              <TerritoryCard territory={t} category={category} year={year} game={game} />
            </li>
          ))}
        </ul>
      )}
      {game === 'capitals' && category === 'Continents' && (
        <p className="source-note">No capital for continents.</p>
      )}
    </div>
  )
}
