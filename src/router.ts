import { useSyncExternalStore } from 'react'
import type { DailyKind, MetricId } from './api'
import { parseMetric } from './metrics'

/**
 * Path-based routes (History API). The server must serve index.html for
 * unknown paths so deep links work:
 *
 *   / or /daily                 today's CoM daily game (always the present)
 *   /capitals                   today's Capitals Daily (separate schedule)
 *   /random[?c=<group>][&y=][&m=]  CoM random game; `m` is people, forest, lights, or cows
 *   /play/<id>[?y=][&m=]        CoM game on a specific territory
 *   /catalog                    CoM region cards
 *   /catalog?c=<group>          territories in one group
 *   /catalog/<id>[?c=<group>]   one territory's heat map and answer
 *   /about, /sources, /account  CoM shared pages
 *   /capitals/random[?c=]       Capitals random (always the capital, always the present)
 *   /capitals/play/<id>         capital game on a specific territory
 *   /capitals/catalog           Capitals region cards
 *   /capitals/catalog/<id>      one territory, Play defaults to the capital
 *   /capitals/about, /sources, /account
 *   /reel[/<id>][?mainland=1]   local-only CoM migration Shorts studio (dev)
 *
 * CoM Catalog and Random take `y=<year>` to time travel (e.g. /catalog?y=1970).
 * `m` is ignored while time traveling (population only). Daily never time-travels.
 * Capitals pages stay in the present.
 *
 * Old `#/…` links, `/random?m=capital`, `/play/<id>?m=capital`, and
 * `/account?game=capitals` are rewritten to the matching path on load.
 */
export type Route =
  | {
      page: 'random'
      game: DailyKind
      category: string | null
      year: number | null
      metric: MetricId
    }
  | {
      page: 'play'
      game: DailyKind
      id: string
      year: number | null
      metric: MetricId
    }
  | { page: 'catalog'; game: DailyKind; category: string | null; year: number | null }
  | {
      page: 'territory'
      game: DailyKind
      id: string
      category: string | null
      year: number | null
    }
  | { page: 'daily' }
  | { page: 'capitals' }
  | { page: 'about'; game: DailyKind }
  | { page: 'sources'; game: DailyKind }
  | { page: 'account'; game: DailyKind }
  | { page: 'reel'; id: string | null; mainland?: boolean }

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

function capitalsRandom(category: string | null): Route {
  return { page: 'random', game: 'capitals', category, year: null, metric: 'capital' }
}

function comMetric(year: number | null, raw: string | null): MetricId {
  if (year) return 'population'
  const metric = parseMetric(raw)
  return metric === 'capital' ? 'population' : metric
}

export function parseRoute(pathWithSearch: string): Route {
  const raw = pathWithSearch.startsWith('#') ? pathWithSearch.slice(1) : pathWithSearch
  const [path, query = ''] = raw.split('?')
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent)
  const params = new URLSearchParams(query)
  const category = params.get('c')
  const y = Number(params.get('y'))
  const year = Number.isInteger(y) && y > 0 ? y : null
  const asked = year ? 'population' : parseMetric(params.get('m'))

  if (parts[0] === 'capitals') {
    const sub = parts[1]
    if (!sub) return { page: 'capitals' }
    if (sub === 'random') return capitalsRandom(category)
    if (sub === 'play') {
      return parts[2]
        ? { page: 'play', game: 'capitals', id: parts[2], year: null, metric: 'capital' }
        : capitalsRandom(null)
    }
    if (sub === 'catalog') {
      return parts[2]
        ? { page: 'territory', game: 'capitals', id: parts[2], category, year: null }
        : { page: 'catalog', game: 'capitals', category, year: null }
    }
    if (sub === 'about') return { page: 'about', game: 'capitals' }
    if (sub === 'sources') return { page: 'sources', game: 'capitals' }
    if (sub === 'account') return { page: 'account', game: 'capitals' }
    return { page: 'capitals' }
  }

  switch (parts[0]) {
    case 'play':
      if (asked === 'capital') {
        return parts[1]
          ? { page: 'play', game: 'capitals', id: parts[1], year: null, metric: 'capital' }
          : capitalsRandom(null)
      }
      return parts[1]
        ? {
            page: 'play',
            game: 'com',
            id: parts[1],
            year,
            metric: comMetric(year, params.get('m')),
          }
        : {
            page: 'random',
            game: 'com',
            category: null,
            year,
            metric: comMetric(year, params.get('m')),
          }
    case 'catalog':
      return parts[1]
        ? { page: 'territory', game: 'com', id: parts[1], category, year }
        : { page: 'catalog', game: 'com', category, year }
    case 'random':
      if (asked === 'capital') return capitalsRandom(category)
      return {
        page: 'random',
        game: 'com',
        category,
        year,
        metric: comMetric(year, params.get('m')),
      }
    case 'about':
      return { page: 'about', game: 'com' }
    case 'sources':
      return { page: 'sources', game: 'com' }
    case 'account':
      return { page: 'account', game: params.get('game') === 'capitals' ? 'capitals' : 'com' }
    case 'reel':
      return { page: 'reel', id: parts[1] ?? null, mainland: params.get('mainland') === '1' }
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
  else if (metric && metric !== 'population' && metric !== 'capital') params.set('m', metric)
  const query = params.toString().replace(/\+/g, '%20')
  return query ? `${path}?${query}` : path
}

function gamePath(game: DailyKind, path: string): string {
  return game === 'capitals' ? `/capitals${path}` : path
}

export function routeHref(route: Route): string {
  switch (route.page) {
    case 'random':
      return withQuery(
        gamePath(route.game, '/random'),
        route.category,
        route.game === 'capitals' ? null : route.year,
        route.game === 'capitals' ? 'population' : route.metric,
      )
    case 'play':
      return withQuery(
        gamePath(route.game, `/play/${encodeURIComponent(route.id)}`),
        null,
        route.game === 'capitals' ? null : route.year,
        route.game === 'capitals' ? 'population' : route.metric,
      )
    case 'catalog':
      return withQuery(gamePath(route.game, '/catalog'), route.category, route.game === 'capitals' ? null : route.year)
    case 'territory':
      return withQuery(
        gamePath(route.game, `/catalog/${encodeURIComponent(route.id)}`),
        route.category,
        route.game === 'capitals' ? null : route.year,
        'population',
      )
    case 'daily':
      return '/daily'
    case 'capitals':
      return '/capitals'
    case 'about':
      return gamePath(route.game, '/about')
    case 'sources':
      return gamePath(route.game, '/sources')
    case 'account':
      return gamePath(route.game, '/account')
    case 'reel': {
      const path = route.id ? `/reel/${encodeURIComponent(route.id)}` : '/reel'
      const onReel =
        typeof window !== 'undefined' &&
        (window.location.pathname === '/reel' || window.location.pathname.startsWith('/reel/'))
      const params = onReel ? new URLSearchParams(window.location.search) : new URLSearchParams()
      if (route.mainland) params.set('mainland', '1')
      else params.delete('mainland')
      const qs = params.toString()
      return qs ? `${path}?${qs}` : path
    }
  }
}

/** Absolute URL for sharing (origin + path). */
export function absoluteHref(route: Route): string {
  return new URL(routeHref(route), window.location.origin).href
}

/**
 * The same Random or Catalog place in the other game. Daily, About, and
 * the other shared pages return null. Capitals has no time travel, and
 * its Random pool does not include Continents.
 */
export function peerRoute(route: Route): Route | null {
  const other: DailyKind = routeGame(route) === 'capitals' ? 'com' : 'capitals'
  const metric = other === 'capitals' ? 'capital' : 'population'
  if (route.page === 'random') {
    const category = other === 'capitals' && route.category === 'Continents' ? null : route.category
    return { page: 'random', game: other, category, year: null, metric }
  }
  if (route.page === 'play') {
    // Continents have no capital, so Cap opens the catalog page instead of Play.
    if (other === 'capitals' && route.id.startsWith('continent-')) {
      return {
        page: 'territory',
        game: other,
        id: route.id,
        category: 'Continents',
        year: null,
      }
    }
    return { page: 'play', game: other, id: route.id, year: null, metric }
  }
  if (route.page === 'catalog') {
    return { page: 'catalog', game: other, category: route.category, year: null }
  }
  if (route.page === 'territory') {
    return {
      page: 'territory',
      game: other,
      id: route.id,
      category: route.category,
      year: null,
    }
  }
  return null
}

/** Which game owns this route. The reel studio stays on Countries-CoM. */
export function routeGame(route: Route): DailyKind {
  if (route.page === 'daily' || route.page === 'reel') return 'com'
  if (route.page === 'capitals') return 'capitals'
  return route.game
}

export function gameHome(game: DailyKind): Route {
  return game === 'capitals' ? { page: 'capitals' } : { page: 'daily' }
}

/** The time-travel year of a route, or null in the present / on Daily / About / Sources / Account. */
export function routeYear(route: Route): number | null {
  if (routeGame(route) === 'capitals') return null
  return route.page === 'daily' ||
    route.page === 'capitals' ||
    route.page === 'about' ||
    route.page === 'sources' ||
    route.page === 'account' ||
    route.page === 'reel'
    ? null
    : route.year
}

export function routeMetric(route: Route): MetricId {
  if (routeGame(route) === 'capitals') return 'capital'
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

/** Rewrite legacy capital and account URLs onto the path that owns that game. */
export function canonicalizePath() {
  const raw = currentPath()
  if (raw === '/' || raw === '') return
  const href = routeHref(parseRoute(raw))
  if (href !== raw) window.history.replaceState(null, '', href)
}

/**
 * Same-origin `<a href="/…">` clicks use the History API instead of a full
 * reload. External links, new tabs, and `/api` are left alone.
 */
export function installClientRouting() {
  migrateHashRoute()
  canonicalizePath()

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
    canonicalizePath()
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
  window.addEventListener('popstate', () => {
    canonicalizePath()
    emit()
  })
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
