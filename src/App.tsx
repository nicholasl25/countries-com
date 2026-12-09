import { useEffect, useState } from 'react'
import type { MetricId } from './api'
import { api } from './api'
import { TimeTravelBanner } from './components/TimeTravel'
import { metricDef } from './metrics'
import { About } from './pages/About'
import { Catalog } from './pages/Catalog'
import { CatalogTerritory } from './pages/CatalogTerritory'
import { DailyGame } from './pages/DailyGame'
import { RandomGame } from './pages/RandomGame'
import { Sources } from './pages/Sources'
import { routeHref, routeMetric, routeYear, useRoute, type Route } from './router'
import './styles.css'

const MENU: { label: string; route: Route; matches: Route['page'][] }[] = [
  { label: 'Daily Game', route: { page: 'daily' }, matches: ['daily'] },
  {
    label: 'Random',
    route: { page: 'random', category: null, year: null, metric: 'population' },
    matches: ['random', 'play'],
  },
  { label: 'Catalog', route: { page: 'catalog', category: null, year: null }, matches: ['catalog', 'territory'] },
]

export default function App() {
  const route = useRoute()
  // Time travel: Catalog and Random as they were in this year. Daily never joins.
  const year = routeYear(route)
  const metric = year ? 'population' : routeMetric(route)
  const theme = metricDef(metric).themeClass
  const [available, setAvailable] = useState<MetricId[]>(['population'])

  useEffect(() => {
    api
      .getMetrics()
      .then((list) => setAvailable(list.map((m) => m.id as MetricId)))
      .catch(() => setAvailable(['population']))
  }, [])

  const pageClass = ['page', year ? 'is-past' : null, !year && theme ? theme : null].filter(Boolean).join(' ')

  return (
    <div className={pageClass}>
      <div className="atmosphere" aria-hidden="true" />

      <header className="mast">
        <div className="mast-inner">
          <a
            className="brand"
            // Time travel is a closed subsection: the brand stays in-year; only
            // "Back to present" leaves. In the present, the brand goes to Daily.
            href={routeHref(year ? { page: 'catalog', category: null, year } : { page: 'daily' })}
          >
            Countries<span className="brand-dot">.</span>CoM (Center of Mass)
          </a>
          <nav className="menu" aria-label="Main">
            {MENU.filter((item) => !(year && item.route.page === 'daily')).map((item) => {
              const active = item.matches.includes(route.page)
              // Inside time travel, Random and Catalog keep the year. Daily is hidden.
              let target: Route = item.route
              if (item.route.page === 'random') {
                target = { page: 'random', category: null, year, metric: year ? 'population' : metric }
              } else if (item.route.page === 'catalog') {
                target = { page: 'catalog', category: null, year }
              }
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
            key={`random-${route.category ?? ''}-${route.year ?? 'present'}-${route.metric}`}
            category={route.category}
            year={route.year}
            metric={route.metric}
            availableMetrics={available}
          />
        )}
        {route.page === 'play' && (
          <RandomGame
            key={`play-${route.id}-${route.year ?? 'present'}-${route.metric}`}
            territoryId={route.id}
            year={route.year}
            metric={route.metric}
            availableMetrics={available}
          />
        )}
        {route.page === 'catalog' && (
          <Catalog key={route.year ?? 'present'} category={route.category} year={route.year} />
        )}
        {route.page === 'territory' && (
          <CatalogTerritory id={route.id} category={route.category} year={route.year} />
        )}
        {route.page === 'daily' && <DailyGame />}
        {route.page === 'about' && <About />}
        {route.page === 'sources' && <Sources />}
      </main>

      <footer className="foot">
        {route.page === 'sources' ? (
          <p>
            Open datasets only. Click a name above for the original download page.{' '}
            <a href={routeHref({ page: 'about' })}>About the game</a>
          </p>
        ) : route.page === 'about' ? (
          <p>
            Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0).{' '}
            <a href={routeHref({ page: 'sources' })}>All sources</a>
          </p>
        ) : year ? (
          <p>
            Borders: CShapes 2.0, ETH Zürich. Population: HYDE 3.2.1, PBL / Utrecht University (CC0).{' '}
            <a href={routeHref({ page: 'about' })}>About</a>
            {' · '}
            <a href={routeHref({ page: 'sources' })}>All sources</a>
          </p>
        ) : metric === 'forest' ? (
          <p>
            Forest data: ESA CCI Biomass v7 aboveground biomass.{' '}
            <a href={routeHref({ page: 'about' })}>About</a>
            {' · '}
            <a href={routeHref({ page: 'sources' })}>All sources</a>
          </p>
        ) : metric === 'lights' ? (
          <p>
            Night lights: VIIRS VNL v2.2 (Earth Observation Group / Payne Institute).{' '}
            <a href={routeHref({ page: 'about' })}>About</a>
            {' · '}
            <a href={routeHref({ page: 'sources' })}>All sources</a>
          </p>
        ) : metric === 'cows' ? (
          <p>
            Cows proxy: EDGAR 2025 enteric fermentation CH₄ (JRC).{' '}
            <a href={routeHref({ page: 'about' })}>About</a>
            {' · '}
            <a href={routeHref({ page: 'sources' })}>All sources</a>
          </p>
        ) : (
          <p>
            Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0).{' '}
            <a href={routeHref({ page: 'about' })}>About</a>
            {' · '}
            <a href={routeHref({ page: 'sources' })}>All sources</a>
          </p>
        )}
      </footer>
    </div>
  )
}
