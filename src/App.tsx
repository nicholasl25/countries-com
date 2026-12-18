import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import type { MetricId } from './api'
import { api } from './api'
import { AuthMenu } from './components/AuthMenu'
import { SiteFooter } from './components/SiteFooter'
import { TimeTravelBanner } from './components/TimeTravel'
import { metricDef } from './metrics'
import { About } from './pages/About'
import { Account } from './pages/Account'
import { Catalog } from './pages/Catalog'
import { CatalogTerritory } from './pages/CatalogTerritory'
import { DailyGame } from './pages/DailyGame'
import { RandomGame } from './pages/RandomGame'
import { Reel } from './pages/Reel'
import { Sources } from './pages/Sources'
import { routeHref, routeMetric, routeYear, useRoute, type Route } from './router'
import './styles.css'

class ReelBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }

  static getDerivedStateFromError(error: Error) {
    return { error: error.message }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Reel crashed', error, info.componentStack)
  }

  render() {
    if (this.state.error) {
      return (
        <p className="error">
          Reel studio crashed: {this.state.error}. Reload the page.
        </p>
      )
    }
    return this.props.children
  }
}

const MENU: { label: string; route: Route; matches: Route['page'][] }[] = [
  { label: 'Daily Game', route: { page: 'daily' }, matches: ['daily'] },
  {
    label: 'Random',
    route: { page: 'random', category: null, year: null, metric: 'population' },
    matches: ['random', 'play'],
  },
  { label: 'Catalog', route: { page: 'catalog', category: null, year: null }, matches: ['catalog', 'territory'] },
  ...(import.meta.env.DEV
    ? [{ label: 'Reel', route: { page: 'reel' as const, id: null }, matches: ['reel' as const] }]
    : []),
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

      <a className="skip-link" href="#main">
        Skip to content
      </a>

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
          <div className="mast-end">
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
            <AuthMenu />
          </div>
        </div>
      </header>

      <main id="main" className="stage" tabIndex={-1}>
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
        {route.page === 'account' && <Account />}
        {import.meta.env.DEV && route.page === 'reel' && (
          <ReelBoundary>
            <Reel
              id={route.id}
              autoRecord={new URLSearchParams(window.location.search).get('auto') === '1'}
            />
          </ReelBoundary>
        )}
        {import.meta.env.PROD && route.page === 'reel' && (
          <p className="muted">Reel studio is local-only (run `npm run dev`).</p>
        )}
      </main>

      <footer className="foot">
        <SiteFooter route={route} year={year} metric={metric} />
      </footer>
    </div>
  )
}
