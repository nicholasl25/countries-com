import { TimeTravelBanner } from './components/TimeTravel'
import { Catalog } from './pages/Catalog'
import { CatalogTerritory } from './pages/CatalogTerritory'
import { DailyGame } from './pages/DailyGame'
import { RandomGame } from './pages/RandomGame'
import { routeHref, routeYear, useRoute, type Route } from './router'
import './styles.css'

const MENU: { label: string; route: Route; matches: Route['page'][] }[] = [
  { label: 'Daily Game', route: { page: 'daily' }, matches: ['daily'] },
  { label: 'Random', route: { page: 'random', category: null, year: null }, matches: ['random', 'play'] },
  { label: 'Catalog', route: { page: 'catalog', category: null, year: null }, matches: ['catalog', 'territory'] },
]

export default function App() {
  const route = useRoute()
  // Time travel: Catalog and Random as they were in this year. Daily never joins.
  const year = routeYear(route)

  return (
    <div className={`page${year ? ' is-past' : ''}`}>
      <div className="atmosphere" aria-hidden="true" />

      <header className="mast">
        <div className="mast-inner">
        <a
          className="brand"
          // Time travel is a closed subsection: the brand stays in-year; only
          // "Back to present" leaves. In the present, the brand goes to Daily.
          href={routeHref(
            year
              ? { page: 'catalog', category: null, year }
              : { page: 'daily' },
          )}
        >
          Countries<span className="brand-dot">.</span>CoM (Center of Mass)
        </a>
        <nav className="menu" aria-label="Main">
          {MENU.filter((item) => !(year && item.route.page === 'daily')).map((item) => {
            const active = item.matches.includes(route.page)
            // Inside time travel, Random and Catalog keep the year. Daily is hidden.
            const target =
              item.route.page === 'random' || item.route.page === 'catalog'
                ? { ...item.route, year }
                : item.route
            return (
              <a
                key={item.label}
                className={`menu-item${active ? ' is-active' : ''}`}
                href={routeHref(target)}
                aria-current={active ? 'page' : undefined}
              >
                {item.label}
              </a>
            )
          })}
        </nav>
        </div>
      </header>

      <main className="stage">
        {year && <TimeTravelBanner year={year} />}
        {route.page === 'random' && (
          <RandomGame
            key={`random-${route.category ?? ''}-${route.year ?? 'present'}`}
            category={route.category}
            year={route.year}
          />
        )}
        {route.page === 'play' && (
          <RandomGame key={`play-${route.id}-${route.year ?? 'present'}`} territoryId={route.id} year={route.year} />
        )}
        {route.page === 'catalog' && (
          <Catalog key={route.year ?? 'present'} category={route.category} year={route.year} />
        )}
        {route.page === 'territory' && (
          <CatalogTerritory id={route.id} category={route.category} year={route.year} />
        )}
        {route.page === 'daily' && <DailyGame />}
      </main>

      <footer className="foot">
        {year ? (
          <p>
            Borders: CShapes 2.0, ETH Zürich. Population: HYDE 3.2.1, PBL / Utrecht University (CC0).
          </p>
        ) : (
          <p>Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0).</p>
        )}
      </footer>
    </div>
  )
}
