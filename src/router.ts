import { useSyncExternalStore } from 'react'
import type { MetricId } from './api'
import { parseMetric } from './metrics'

/**
 * Path-based routes (History API). The server must serve index.html for
 * unknown paths so deep links work:
 *
 *   / or /daily                 today's daily game (always the present)
 *   /random[?c=<group>][&y=][&m=]  random game; `m` is the CoM metric
 *   /play/<id>[?y=][&m=]        game on a specific territory
 *   /catalog                    region cards
 *   /catalog?c=<group>          territories in one group
 *   /catalog/<id>[?c=<group>]   one territory's heat map and answer
 *   /about                      how the game works
 *   /sources                    data source credits and links
 *   /account                    signed-in score history (or sign-in)
 *   /reel[/<id>]                local-only CoM migration Shorts studio (dev)
 *
 * Catalog and Random take `y=<year>` to time travel (e.g. /catalog?y=1970).
 * `m` is ignored while time traveling (population only). Daily never time-travels.
 *
 * Old `#/…` links are rewritten to paths on load.
 */
export type Route =
  | { page: 'random'; category: string | null; year: number | null; metric: MetricId }
  | { page: 'play'; id: string; year: number | null; metric: MetricId }
  | { page: 'catalog'; category: string | null; year: number | null }
  | { page: 'territory'; id: string; category: string | null; year: number | null }
  | { page: 'daily' }
  | { page: 'about' }
  | { page: 'sources' }
  | { page: 'account' }
  | { page: 'reel'; id: string | null }

const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`
}

/** Turn a `#/…` bookmark into a real path once, then drop the hash. */
export function migrateHashRoute() {
  const hash = window.location.hash
  if (!hash.startsWith('#/')) return
  const next = hash.slice(1) || '/'
  window.history.replaceState(null, '', next)
}

export function parseRoute(pathWithSearch: string): Route {
  const raw = pathWithSearch.startsWith('#') ? pathWithSearch.slice(1) : pathWithSearch
  const [path, query = ''] = raw.split('?')
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  const params = new URLSearchParams(query)
  const category = params.get('c')
  const y = Number(params.get('y'))
  const year = Number.isInteger(y) && y > 0 ? y : null
  // Time travel is population-only.
  const metric = year ? 'population' : parseMetric(params.get('m'))

  switch (parts[0]) {
    case 'play':
      return parts[1]
        ? { page: 'play', id: parts[1], year, metric }
        : { page: 'random', category: null, year, metric }
    case 'catalog':
      return parts[1]
        ? { page: 'territory', id: parts[1], category, year }
        : { page: 'catalog', category, year }
    case 'random':
      return { page: 'random', category, year, metric }
    case 'about':
      return { page: 'about' }
    case 'sources':
      return { page: 'sources' }
    case 'account':
      return { page: 'account' }
    case 'reel':
      return { page: 'reel', id: parts[1] ?? null }
    case 'daily':
    case undefined:
    default:
      // Daily is always the present, even if a stray `y` is in the URL.
      return { page: 'daily' }
  }
}

function withQuery(
  path: string,
  category: string | null,
  year: number | null = null,
  metric: MetricId = 'population',
): string {
  const params = new URLSearchParams()
  if (category) params.set('c', category)
  if (year) params.set('y', String(year))
  else if (metric && metric !== 'population') params.set('m', metric)
  const query = params.toString().replace(/\+/g, '%20')
  return query ? `${path}?${query}` : path
}

export function routeHref(route: Route): string {
  switch (route.page) {
    case 'random':
      return withQuery('/random', route.category, route.year, route.metric)
    case 'play':
      return withQuery(`/play/${encodeURIComponent(route.id)}`, null, route.year, route.metric)
    case 'catalog':
      return withQuery('/catalog', route.category, route.year)
    case 'territory':
      return withQuery(`/catalog/${encodeURIComponent(route.id)}`, route.category, route.year)
    case 'daily':
      return '/daily'
    case 'about':
      return '/about'
    case 'sources':
      return '/sources'
    case 'account':
      return '/account'
    case 'reel':
      return route.id ? `/reel/${encodeURIComponent(route.id)}` : '/reel'
  }
}

/** Absolute URL for sharing (origin + path). */
export function absoluteHref(route: Route): string {
  return new URL(routeHref(route), window.location.origin).href
}

/** The time-travel year of a route, or null in the present / on Daily / About / Sources / Account. */
export function routeYear(route: Route): number | null {
  return route.page === 'daily' ||
    route.page === 'about' ||
    route.page === 'sources' ||
    route.page === 'account' ||
    route.page === 'reel'
    ? null
    : route.year
}

export function routeMetric(route: Route): MetricId {
  if (route.page === 'random' || route.page === 'play') return route.metric
  return 'population'
}

export function navigate(route: Route) {
  const href = routeHref(route)
  if (href !== currentPath()) {
    window.history.pushState(null, '', href)
  }
  emit()
}

/**
 * Same-origin `<a href="/…">` clicks use the History API instead of a full
 * reload. External links, new tabs, and `/api` are left alone.
 */
export function installClientRouting() {
  migrateHashRoute()

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

    const target = event.target
    if (!(target instanceof Element)) return
    const anchor = target.closest('a')
    if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return

    const href = anchor.getAttribute('href')
    if (!href || href.startsWith('mailto:') || href.startsWith('tel:')) return

    let url: URL
    try {
      url = new URL(href, window.location.href)
    } catch {
      return
    }
    if (url.origin !== window.location.origin) return
    if (url.pathname.startsWith('/api')) return

    event.preventDefault()
    const next = `${url.pathname}${url.search}`
    if (next !== currentPath()) {
      window.history.pushState(null, '', next)
    }
    emit()
  })
}

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', emit)
}

/** Subscribe to path changes (pushState, link clicks, back/forward). */
export function onRouteChange(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The current route; re-renders on navigation. */
export function useRoute(): Route {
  const path = useSyncExternalStore(subscribe, currentPath, () => '/')
  return parseRoute(path)
}
