import { useSyncExternalStore } from 'react'

/**
 * Hash-based routes, so the app works from any static host without server
 * rewrites:
 *
 *   #/ or #/daily              today's daily game (default; always the present)
 *   #/random[?c=<group>][&y=]  random game: 100 largest countries by default,
 *                              `all`, or a catalog group (e.g. `US States`);
 *                              `y` plays that year's catalog instead
 *   #/play/<id>[?y=]           game on a specific territory (optionally in `y`)
 *   #/catalog                  region cards
 *   #/catalog?c=<group>        territories in one group
 *   #/catalog/<id>[?c=<group>] one territory's heat map and answer
 *
 * Catalog and Random take `y=<year>` to time travel (e.g. #/random?y=1970).
 * Daily never does: it's always today's present-day rounds.
 */
export type Route =
  | { page: 'random'; category: string | null; year: number | null }
  | { page: 'play'; id: string; year: number | null }
  | { page: 'catalog'; category: string | null; year: number | null }
  | { page: 'territory'; id: string; category: string | null; year: number | null }
  | { page: 'daily' }

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?')
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  const params = new URLSearchParams(query)
  const category = params.get('c')
  const y = Number(params.get('y'))
  const year = Number.isInteger(y) && y > 0 ? y : null

  switch (parts[0]) {
    case 'play':
      return parts[1]
        ? { page: 'play', id: parts[1], year }
        : { page: 'random', category: null, year }
    case 'catalog':
      return parts[1]
        ? { page: 'territory', id: parts[1], category, year }
        : { page: 'catalog', category, year }
    case 'random':
      return { page: 'random', category, year }
    case 'daily':
    default:
      // Daily is always the present, even if a stray `y` is in the URL.
      return { page: 'daily' }
  }
}

function withQuery(path: string, category: string | null, year: number | null = null): string {
  const params = new URLSearchParams()
  if (category) params.set('c', category)
  if (year) params.set('y', String(year))
  const query = params.toString().replace(/\+/g, '%20')
  return query ? `${path}?${query}` : path
}

export function routeHref(route: Route): string {
  switch (route.page) {
    case 'random':
      return withQuery('#/random', route.category, route.year)
    case 'play':
      return withQuery(`#/play/${encodeURIComponent(route.id)}`, null, route.year)
    case 'catalog':
      return withQuery('#/catalog', route.category, route.year)
    case 'territory':
      return withQuery(`#/catalog/${encodeURIComponent(route.id)}`, route.category, route.year)
    case 'daily':
      return '#/daily'
  }
}

/** The time-travel year of a route, or null in the present / on Daily. */
export function routeYear(route: Route): number | null {
  return route.page === 'daily' ? null : route.year
}

export function navigate(route: Route) {
  window.location.hash = routeHref(route)
}

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

/** The current route; re-renders on navigation. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return parseRoute(hash)
}
