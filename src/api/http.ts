import {
  ApiError,
  type Catalog,
  type CatalogDetail,
  type DailyGame,
  type GameApi,
  type GuessResult,
  type LatLon,
  type Territory,
  type TerritoryQuery,
  type WorldMap,
} from './types'

/**
 * HTTP implementation of `GameApi`. Routes the backend needs to provide
 * (all JSON, relative to `baseUrl`):
 *
 *   GET  /territory[?id=|?category=|?year=]  -> Territory (with GeoJSON `shape`)
 *   POST /guess            -> GuessResult
 *        body: { territoryId: string, guess: { lat, lon }, year?: number }
 *   GET  /catalog[?year=]  -> Catalog
 *   GET  /catalog/{id}[?year=] -> CatalogDetail
 *   GET  /world[?year=]    -> WorldMap
 *   GET  /continents       -> WorldMap (continent outlines)
 *   GET  /years            -> { years: number[] } (time travel)
 *   GET  /daily?date=YYYY-MM-DD -> DailyGame
 *
 * Non-2xx responses may include `{ "error": "message" }`.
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
    getTerritory: (query: TerritoryQuery = {}) => {
      const params = new URLSearchParams()
      if (query.id) params.set('id', query.id)
      if (query.category) params.set('category', query.category)
      if (query.year) params.set('year', String(query.year))
      const qs = params.toString()
      return request<Territory>(qs ? `/territory?${qs}` : '/territory')
    },
    submitGuess: (territoryId: string, guess: LatLon, year?: number | null) =>
      request<GuessResult>('/guess', {
        method: 'POST',
        body: JSON.stringify({ territoryId, guess, ...(year != null ? { year } : {}) }),
      }),
    getCatalog: (year?: number | null) => request<Catalog>(`/catalog${yearQuery(year)}`),
    getCatalogDetail: (id: string, year?: number | null) =>
      request<CatalogDetail>(`/catalog/${encodeURIComponent(id)}${yearQuery(year)}`),
    getWorld: (year?: number | null) => request<WorldMap>(`/world${yearQuery(year)}`),
    getTimeTravelYears: () => request<{ years: number[] }>('/years').then((r) => r.years),
    getContinents: () => request<WorldMap>('/continents'),
    getDaily: (date: string) => request<DailyGame>(`/daily?date=${encodeURIComponent(date)}`),
  }
}
