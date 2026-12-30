import { Component, lazy, Suspense, useEffect, useState, type ErrorInfo, type ReactNode } from 'react'
import type { MetricId } from './api'
import { api } from './api'
import { AuthMenu } from './components/AuthMenu'
import { GameVersionSwitch } from './components/GameVersionSwitch'
import { SiteFooter } from './components/SiteFooter'
import { TimeTravelBanner } from './components/TimeTravel'
import { metricDef } from './metrics'
import { About } from './pages/About'
import { Account } from './pages/Account'
import { Catalog } from './pages/Catalog'
import { CatalogTerritory } from './pages/CatalogTerritory'
import { DailyGame } from './pages/DailyGame'
import { RandomGame } from './pages/RandomGame'
import { Sources } from './pages/Sources'
import {
  gameHome,
  routeGame,
  routeHref,
  routeMetric,
  routeYear,
  useRoute,
} from './router'
import './styles.css'

const Reel = lazy(() => import('./reel/Reel').then((m) => ({ default: m.Reel })))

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

export default function App() {
  const route = useRoute()
  const game = routeGame(route)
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

  useEffect(() => {
    document.title =
      game === 'capitals' ? 'Countries-Cap: guess the capital' : 'Countries-CoM: guess the population center'
  }, [game])

  const comMetrics = available.filter((id) => id !== 'capital')
  const pageClass = ['page', year ? 'is-past' : null, !year && theme ? theme : null].filter(Boolean).join(' ')

  const menu: { label: string; href: string; active: boolean }[] = [
    {
      label: 'Daily Game',
      href: routeHref(gameHome(game)),
      active: route.page === 'daily' || route.page === 'capitals',
    },
    {
      label: 'Random',
      href: routeHref(
        game === 'capitals'
          ? { page: 'random', game, category: null, year: null, metric: 'capital' }
          : {
              page: 'random',
              game,
              category: null,
              year,
              metric: year ? 'population' : route.page === 'random' || route.page === 'play' ? route.metric : 'population',
            },
      ),
      active: route.page === 'random' || route.page === 'play',
    },
    {
      label: 'Catalog',
      href: routeHref({ page: 'catalog', game, category: null, year }),
      active: route.page === 'catalog' || route.page === 'territory',
    },
  ]
  if (import.meta.env.DEV) {
    menu.push({
      label: 'Reel',
      href: routeHref({ page: 'reel', id: null }),
      active: route.page === 'reel',
    })
  }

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
            // "Back to present" leaves. In the present, the brand goes to the active game.
            href={routeHref(year ? { page: 'catalog', game: 'com', category: null, year } : gameHome(game))}
          >
            {game === 'capitals' ? (
              <>
                Countries<span className="brand-dot">-</span>Cap
              </>
            ) : (
              <>
                Countries<span className="brand-dot">-</span>CoM (Center of Mass)
              </>
            )}
          </a>
          <div className="mast-end">
            <nav className="menu" aria-label="Main">
              {menu
                .filter((item) => !(year && item.label === 'Daily Game'))
                .map((item) => (
                  <a
                    key={item.label}
                    className={`menu-item${item.active ? ' is-active' : ''}`}
                    href={item.href}
                    aria-current={item.active ? 'page' : undefined}
                  >
                    {item.label}
                  </a>
                ))}
            </nav>
            <AuthMenu />
          </div>
        </div>
      </header>

      <main id="main" className="stage" tabIndex={-1}>
        {year && <TimeTravelBanner year={year} />}
        {route.page === 'random' && (
          <RandomGame
            key={`random-${route.game}-${route.category ?? ''}-${route.year ?? 'present'}-${route.metric}`}
            game={route.game}
            category={route.category}
            year={route.year}
            metric={route.metric}
            availableMetrics={route.game === 'capitals' ? ['capital'] : comMetrics}
          />
        )}
        {route.page === 'play' && (
          <RandomGame
            key={`play-${route.game}-${route.id}-${route.year ?? 'present'}-${route.metric}`}
            game={route.game}
            territoryId={route.id}
            year={route.year}
            metric={route.metric}
            availableMetrics={route.game === 'capitals' ? ['capital'] : comMetrics}
          />
        )}
        {route.page === 'catalog' && (
          <Catalog
            key={`${route.game}-${route.year ?? 'present'}`}
            game={route.game}
            category={route.category}
            year={route.year}
          />
        )}
        {route.page === 'territory' && (
          <CatalogTerritory
            key={`${route.game}-${route.id}-${route.year ?? 'present'}`}
            game={route.game}
            id={route.id}
            category={route.category}
            year={route.year}
          />
        )}
        {route.page === 'daily' && <DailyGame />}
        {route.page === 'capitals' && <DailyGame kind="capitals" />}
        {route.page === 'about' && <About />}
        {route.page === 'sources' && <Sources />}
        {route.page === 'account' && <Account />}
        {route.page === 'catalog' && <GameVersionSwitch route={route} />}
        {import.meta.env.DEV && route.page === 'reel' && (
          <ReelBoundary>
            <Suspense fallback={<p className="muted">Loading reel studio…</p>}>
              <Reel
                id={route.id}
                mainland={Boolean(route.mainland)}
                autoRecord={new URLSearchParams(window.location.search).get('auto') === '1'}
              />
            </Suspense>
          </ReelBoundary>
        )}
        {import.meta.env.PROD && route.page === 'reel' && (
          <p className="muted">Reel studio is local-only (run `npm run dev`).</p>
        )}
      </main>

      <footer className="foot">
        <SiteFooter route={route} year={year} metric={metric} />
        <a
          className="foot-badge"
          href="https://mydaily.games/"
          target="_blank"
          rel="noopener"
        >
          <img
            src="https://mydaily.games/badge/listed-light.svg"
            alt="Listed on mydaily.games"
            width={230}
            height={64}
          />
        </a>
      </footer>
    </div>
  )
}
