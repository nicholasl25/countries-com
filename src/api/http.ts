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
  type ReelTimeline,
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
 *   GET  /reel/{id} -> ReelTimeline  (local)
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
    getReel: (id) => request<ReelTimeline>(`/reel/${encodeURIComponent(id)}`),
    getDaily: (date) => request<DailyGame>(`/daily?date=${encodeURIComponent(date)}`),
    submitDailyScore: (body, accessToken) =>
      request<DailyScoreResult>('/daily/score', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined,
      }),
    getDailyStats: (date) => request<DailyStats>(`/daily/stats?date=${encodeURIComponent(date)}`),
    getMyScores: (accessToken) =>
      request<MyScores>('/me/scores', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
  }
}
