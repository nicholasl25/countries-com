import type { MetricId } from '../api'
import { routeHref, type Route } from '../router'

type Props = {
  route: Route
  year: number | null
  metric: MetricId
}

/** Context-specific data credit line at the bottom of every page. */
export function SiteFooter({ route, year, metric }: Props) {
  if (route.page === 'sources') {
    return (
      <p>
        Open datasets only. Click a name above for the original download page.{' '}
        <a href={routeHref({ page: 'about' })}>About the game</a>
      </p>
    )
  }
  if (route.page === 'about' || route.page === 'account') {
    return (
      <p>
        Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0).{' '}
        <a href={routeHref({ page: 'sources' })}>All sources</a>
      </p>
    )
  }
  if (route.page === 'reel') {
    return (
      <p>
        Historical: CShapes 2.0 + HYDE 3.2.1. Present: GHS-POP 2025. Local reel studio — not deployed.{' '}
        <a href={routeHref({ page: 'sources' })}>All sources</a>
      </p>
    )
  }
  if (year) {
    return (
      <p>
        Borders: CShapes 2.0, ETH Zürich. Population: HYDE 3.2.1, PBL / Utrecht University (CC0).{' '}
        <a href={routeHref({ page: 'about' })}>About</a>
        {' · '}
        <a href={routeHref({ page: 'sources' })}>All sources</a>
      </p>
    )
  }
  if (metric === 'forest') {
    return (
      <p>
        Forest data: ESA CCI Biomass v7 aboveground biomass.{' '}
        <a href={routeHref({ page: 'about' })}>About</a>
        {' · '}
        <a href={routeHref({ page: 'sources' })}>All sources</a>
      </p>
    )
  }
  if (metric === 'lights') {
    return (
      <p>
        Night lights: VIIRS VNL v2.2 (Earth Observation Group / Payne Institute).{' '}
        <a href={routeHref({ page: 'about' })}>About</a>
        {' · '}
        <a href={routeHref({ page: 'sources' })}>All sources</a>
      </p>
    )
  }
  if (metric === 'cows') {
    return (
      <p>
        Cows proxy: EDGAR 2025 enteric fermentation CH₄ (JRC).{' '}
        <a href={routeHref({ page: 'about' })}>About</a>
        {' · '}
        <a href={routeHref({ page: 'sources' })}>All sources</a>
      </p>
    )
  }
  return (
    <p>
      Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0).{' '}
      <a href={routeHref({ page: 'about' })}>About</a>
      {' · '}
      <a href={routeHref({ page: 'sources' })}>All sources</a>
    </p>
  )
}
