import {
  ApiError,
  type Catalog,
  type CatalogDetail,
  type DailyGame,
  type DailyScoreResult,
  type DailyStats,
  type DensityGrid,
  type GameApi,
  type GuessResult,
  type MetricId,
  type MetricInfo,
  type MyScores,
  type ReelCatalogEntry,
  type ReelChangeTimeline,
  type ReelClimateChangeTimeline,
  type ReelClimateKind,
  type ReelLanduseTimeline,
  type ReelOverlay,
  type ReelOverlayKind,
  type ReelPresent,
  type ReelRegionMetric,
  type ReelRegionScope,
  type ReelRegionTimeline,
  type ReelTimeline,
  type ReelUrbanTimeline,
  type Territory,
  type TerritoryQuery,
  type WorldMap,
} from './types'

/**
 * HTTP implementation of `GameApi`. Routes the backend needs to provide
 * (all JSON, relative to `baseUrl`):
 *
 *   GET  /metrics          -> { metrics: MetricInfo[] }
 *   GET  /territory[?id=|?category=|?year=|?metric=]  -> Territory
 *   POST /guess            -> GuessResult
 *        body: { territoryId, guess: { lat, lon }, year?, metric? }
 *   GET  /catalog[?year=]  -> Catalog
 *   GET  /catalog/{id}[?year=&metric=] -> CatalogDetail
 *   GET  /catalog/{id}/density?metric= -> { metric, density }
 *   GET  /world[?year=]    -> WorldMap
 *   GET  /continents       -> WorldMap
 *   GET  /years            -> { years: number[] }
 *   GET  /reel[?min_years=] -> { territories, snapshotYears }  (local)
 *   GET  /reel/{id}[?mainland=1] -> ReelTimeline  (local)
 *   GET  /reel/regions?scope=&metric= -> ReelRegionTimeline  (local)
 *   GET  /reel/{id}/present[?metric=&mainland=1] -> ReelPresent  (local)
 *   GET  /daily?date=YYYY-MM-DD -> DailyGame
 *   POST /daily/score      -> DailyScoreResult
 *   GET  /daily/stats?date= -> DailyStats
 *   GET  /me/scores        -> MyScores  (Bearer JWT)
 */
function yearQuery(year?: number | null): string {
  return year ? `?year=${year}` : ''
}

export function createHttpApi(baseUrl: string): GameApi {
  const base = baseUrl.replace(/\/+$/, '')

  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response
    try {
      res = await fetch(`${base}${path}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...init?.headers },
      })
    } catch {
      throw new ApiError('Could not reach the server.')
    }

    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      throw new ApiError(body?.error ?? `Request failed (${res.status}).`, res.status)
    }
    return (await res.json()) as T
  }

  return {
    getMetrics: () => request<{ metrics: MetricInfo[] }>('/metrics').then((r) => r.metrics),
    getTerritory: (query: TerritoryQuery = {}) => {
      const params = new URLSearchParams()
      if (query.id) params.set('id', query.id)
      if (query.category) params.set('category', query.category)
      if (query.year) params.set('year', String(query.year))
      if (query.metric && query.metric !== 'population') params.set('metric', query.metric)
      const qs = params.toString()
      return request<Territory>(qs ? `/territory?${qs}` : '/territory')
    },
    submitGuess: (territoryId, guess, year, metric) =>
      request<GuessResult>('/guess', {
        method: 'POST',
        body: JSON.stringify({
          territoryId,
          guess,
          ...(year != null ? { year } : {}),
          ...(metric && metric !== 'population' ? { metric } : {}),
        }),
      }),
    getCatalog: (year) => request<Catalog>(`/catalog${yearQuery(year)}`),
    getCatalogDetail: (id, year, metric) => {
      const params = new URLSearchParams()
      if (year) params.set('year', String(year))
      if (metric && metric !== 'population') params.set('metric', metric)
      const qs = params.toString()
      return request<CatalogDetail>(`/catalog/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`)
    },
    getCatalogDensity: (id, metric) =>
      request<{ metric: MetricId; density: DensityGrid[] }>(
        `/catalog/${encodeURIComponent(id)}/density?metric=${encodeURIComponent(metric)}`,
      ),
    getWorld: (year) => request<WorldMap>(`/world${yearQuery(year)}`),
    getTimeTravelYears: () => request<{ years: number[] }>('/years').then((r) => r.years),
    getContinents: () => request<WorldMap>('/continents'),
    listReels: (minYears = 5) =>
      request<{ territories: ReelCatalogEntry[]; snapshotYears: number[] }>(
        `/reel?min_years=${minYears}`,
      ),
    getReel: (id, mainland) => {
      const qs = mainland ? '?mainland=1' : ''
      return request<ReelTimeline>(`/reel/${encodeURIComponent(id)}${qs}`)
    },
    getReelPresent: (id, metric = 'population', mainland) => {
      const params = new URLSearchParams()
      if (metric && metric !== 'population') params.set('metric', metric)
      if (mainland) params.set('mainland', '1')
      const qs = params.toString()
      return request<ReelPresent>(`/reel/${encodeURIComponent(id)}/present${qs ? `?${qs}` : ''}`)
    },
    getReelChange: (id, opts) => {
      const params = new URLSearchParams()
      if (opts?.fromYear != null) params.set('from_year', String(opts.fromYear))
      if (opts?.toYear != null) params.set('to_year', String(opts.toYear))
      if (opts?.mode) params.set('mode', opts.mode)
      if (opts?.mainland) params.set('mainland', '1')
      const qs = params.toString()
      return request<ReelChangeTimeline>(`/reel/${encodeURIComponent(id)}/change${qs ? `?${qs}` : ''}`)
    },
    getReelLanduse: (id, opts) => {
      const params = new URLSearchParams()
      if (opts?.fromYear != null) params.set('from_year', String(opts.fromYear))
      if (opts?.toYear != null) params.set('to_year', String(opts.toYear))
      if (opts?.mainland) params.set('mainland', '1')
      const qs = params.toString()
      return request<ReelLanduseTimeline>(`/reel/${encodeURIComponent(id)}/landuse${qs ? `?${qs}` : ''}`)
    },
    getReelUrban: (id, opts) => {
      const params = new URLSearchParams()
      if (opts?.fromYear != null) params.set('from_year', String(opts.fromYear))
      if (opts?.toYear != null) params.set('to_year', String(opts.toYear))
      if (opts?.mainland) params.set('mainland', '1')
      const qs = params.toString()
      return request<ReelUrbanTimeline>(`/reel/${encodeURIComponent(id)}/urban${qs ? `?${qs}` : ''}`)
    },
    getReelOverlay: (id, kind: ReelOverlayKind, mainland) => {
      const params = new URLSearchParams()
      params.set('kind', kind)
      if (mainland) params.set('mainland', '1')
      return request<ReelOverlay>(`/reel/${encodeURIComponent(id)}/overlay?${params.toString()}`)
    },
    getReelClimate: (id, kind: ReelClimateKind, opts) => {
      const params = new URLSearchParams()
      params.set('kind', kind)
      if (opts?.fromYear != null) params.set('from_year', String(opts.fromYear))
      if (opts?.toYear != null) params.set('to_year', String(opts.toYear))
      if (opts?.mode) params.set('mode', opts.mode)
      if (opts?.mainland) params.set('mainland', '1')
      return request<ReelClimateChangeTimeline>(
        `/reel/${encodeURIComponent(id)}/climate?${params.toString()}`,
      )
    },
    getReelRegions: (scope: ReelRegionScope, metric: ReelRegionMetric) =>
      request<ReelRegionTimeline>(
        `/reel/regions?scope=${encodeURIComponent(scope)}&metric=${encodeURIComponent(metric)}`,
      ),
    getReelCarbon: (id, opts) => {
      const params = new URLSearchParams()
      if (opts?.fromYear != null) params.set('from_year', String(opts.fromYear))
      if (opts?.toYear != null) params.set('to_year', String(opts.toYear))
      if (opts?.mode) params.set('mode', opts.mode)
      if (opts?.mainland) params.set('mainland', '1')
      const qs = params.toString()
      return request<ReelClimateChangeTimeline>(
        `/reel/${encodeURIComponent(id)}/carbon${qs ? `?${qs}` : ''}`,
      )
    },
    getDaily: (date, game = 'com') => {
      const params = new URLSearchParams({ date })
      if (game !== 'com') params.set('game', game)
      return request<DailyGame>(`/daily?${params.toString()}`)
    },
    submitDailyScore: (body, accessToken) =>
      request<DailyScoreResult>('/daily/score', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      }),
    getDailyStats: (date, game = 'com') => {
      const params = new URLSearchParams({ date })
      if (game !== 'com') params.set('game', game)
      return request<DailyStats>(`/daily/stats?${params.toString()}`)
    },
    getMyScores: (accessToken, game = 'com') => {
      const qs = game !== 'com' ? `?game=${encodeURIComponent(game)}` : ''
      return request<MyScores>(`/me/scores${qs}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
    },
  }
}
