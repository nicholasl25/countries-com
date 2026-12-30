import type { MetricId } from '../api'
import { routeGame, routeHref, type Route } from '../router'

type Props = {
  route: Route
  year: number | null
  metric: MetricId
}

/** Context-specific data credit line at the bottom of every page. */
export function SiteFooter({ route, year, metric }: Props) {
  const game = routeGame(route)
  const about = routeHref({ page: 'about', game })
  const sources = routeHref({ page: 'sources', game })

  if (route.page === 'sources') {
    return (
      <p>
        Open datasets only. Click a name above for the original download page.{' '}
        <a href={about}>About the game</a>
      </p>
    )
  }
  if (route.page === 'about' || route.page === 'account') {
    return (
      <p>
        {game === 'capitals'
          ? 'Capital cities: Natural Earth. '
          : 'Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0). '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  if (route.page === 'reel') {
    return (
      <p>
        Historical: CShapes 2.0 + HYDE 3.2.1. Present: GHS-POP 2025. Local reel studio, not deployed.{' '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  if (year) {
    return (
      <p>
        Borders: CShapes 2.0, ETH Zürich. Population: HYDE 3.2.1, PBL / Utrecht University (CC0).{' '}
        <a href={about}>About</a>
        {' · '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  if (game === 'capitals') {
    return (
      <p>
        Capital cities: Natural Earth. Population heat map: GHS-POP 2025.{' '}
        <a href={about}>About</a>
        {' · '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  if (metric === 'forest') {
    return (
      <p>
        Forest data: ESA CCI Biomass v7 aboveground biomass.{' '}
        <a href={about}>About</a>
        {' · '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  if (metric === 'lights') {
    return (
      <p>
        Night lights: VIIRS VNL v2.2 (Earth Observation Group / Payne Institute).{' '}
        <a href={about}>About</a>
        {' · '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  if (metric === 'cows') {
    return (
      <p>
        Cows proxy: EDGAR 2025 enteric fermentation CH₄ (JRC).{' '}
        <a href={about}>About</a>
        {' · '}
        <a href={sources}>All sources</a>
      </p>
    )
  }
  return (
    <p>
      Population data: GHS-POP 2025, European Commission JRC (CC BY 4.0).{' '}
      <a href={about}>About</a>
      {' · '}
      <a href={sources}>All sources</a>
    </p>
  )
}
