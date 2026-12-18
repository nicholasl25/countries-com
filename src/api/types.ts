import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson'

/**
 * The contract between the frontend and the backend.
 *
 * Everything the UI needs from a server is described here. The backend should
 * implement these shapes (see `http.ts` for the routes).
 *
 * All locations are geographic (lat/lon). Projecting onto the screen is purely
 * a frontend concern, and computing the answer is purely a backend concern —
 * in the game, the true center of mass only comes back from `submitGuess`.
 */

/** A geographic location in degrees. */
export type LatLon = { lat: number; lon: number }

/** GeoJSON outline of a territory (lon/lat coordinates, RFC 7946). */
export type TerritoryShape = Feature<Polygon | MultiPolygon>

export type Territory = {
  id: string
  name: string
  region: string
  shape: TerritoryShape
  /** Present-day metric this territory was fetched for (optional on older servers) */
  metric?: MetricId
}

/**
 * Population density on a lat/lon grid (row 0 = north), for the heat map.
 * For territories crossing the antimeridian, `east` (and maybe `west`) exceed 180.
 */
export type DensityGrid = {
  west: number
  south: number
  east: number
  north: number
  width: number
  height: number
  /** Base64, one byte per cell: 0 = no people, 1–255 = log-scaled density, low to high */
  values: string
}

export type MetricId = 'population' | 'forest' | 'lights' | 'cows'

export type MetricInfo = {
  id: MetricId
  label: string
  shortLabel: string
  noun: string
  massLabel: string
  heatLow: string
  heatHigh: string
  unit: string
}

/** One metric's CoM for catalog overlays (null = no mass in this territory). */
export type MetricCom = {
  trueCom: LatLon
  sigmaKm: number
  mass: number
} | null

export type GuessResult = {
  /** The true weighted center of mass for the active metric */
  trueCom: LatLon
  /**
   * Mass spread, treating it as a 2D normal around the CoM (39% of
   * mass within 1σ). The score scales with it; rings show 1σ, 2σ, 3σ.
   */
  sigmaKm: number
  /** Great-circle distance between the guess and the true CoM */
  distanceKm: number
  /** 0–100 */
  score: number
  /** One grid per group of nearby parts (e.g. mainland France, Réunion, …) */
  density: DensityGrid[]
  /** Present-day metric used for this guess (always population in time travel) */
  metric: MetricId
}

export type CatalogEntry = {
  id: string
  name: string
  region: string
  /** Catalog groups this territory belongs to, e.g. ["Countries", "Europe"] */
  categories: string[]
  /** Name of the world preview map feature containing this territory */
  mapName: string | null
  /** Time travel: today's name when the place was only renamed (Dahomey → "Benin") */
  modernName: string | null
}

export type Catalog = {
  /** The time-travel year, or null for the present */
  year: number | null
  /** Category names in display order */
  categories: string[]
  /** Sorted by name */
  territories: CatalogEntry[]
}

/** Everything about one territory, answer included — for the catalog only. */
export type CatalogDetail = {
  territory: Territory
  /** See `Catalog.year` */
  year: number | null
  /** See `CatalogEntry.modernName` */
  modernName: string | null
  /** Active heat-map / facts metric (population when time traveling) */
  metric: MetricId
  trueCom: LatLon
  /** See `GuessResult.sigmaKm` */
  sigmaKm: number
  population: number
  /** Total mass for the active metric (people, Mg biomass, …) */
  mass: number
  areaKm2: number
  density: DensityGrid[]
  /**
   * Present-day CoMs for every built metric (catalog overlays).
   * Null while time traveling.
   */
  coms: Partial<Record<MetricId, MetricCom>> | null
}

/** Daily round slots: Easy → State → Medium → Hard → Misc. */
export type DailyRoundType = 'easy' | 'state' | 'medium' | 'hard' | 'misc'

/** One scheduled round in the daily game. */
export type DailyRound = {
  type: DailyRoundType
  /** Player-facing label, e.g. "Easy", "Misc · 1900", or "Misc · Forest" */
  label: string
  /** Time-travel year for historical misc rounds; null for the present */
  year: number | null
  /** Present-day CoM weight; always population when `year` is set */
  metric: MetricId
  territory: Territory
}

/** One day's hand-picked rounds, the same for everyone. */
export type DailyGame = {
  /** YYYY-MM-DD */
  date: string
  /** 1 for the first scheduled day (public launch), then 2, 3, … */
  number: number
  rounds: DailyRound[]
}

/** Result of posting today's total to the score store. */
export type DailyScoreResult = {
  /** Number of recorded plays for this date (including yours). */
  plays: number
  /** 0–100: share of today's scores strictly below yours. Null if unknown. */
  betterThan: number | null
  /** Same as `betterThan` (API alias). */
  percentile: number | null
}

/** Histogram of totals for a day (bins of 50 up to 500). */
export type DailyStats = {
  plays: number
  /** Counts for 0–49, 50–99, …, 450–500 */
  buckets: number[]
}

export type MyDailyScore = {
  date: string
  total: number
  rounds: number
}

export type MyScores = {
  personalBest: number | null
  scores: MyDailyScore[]
}

/** Low-detail outlines of every country, for catalog previews. */
export type WorldMap = FeatureCollection<Polygon | MultiPolygon, { name: string | null }>

export type TerritoryQuery = {
  /** A specific territory */
  id?: string
  /** A random territory within this catalog category */
  category?: string
  /** Time travel: pick from that year's catalog */
  year?: number | null
  /** Present-day CoM weight; ignored when `year` is set */
  metric?: MetricId | null
}

/** One year in a CoM migration reel (local tooling). */
export type ReelFrame = {
  year: number
  name: string
  modernName: string | null
  trueCom: LatLon
  sigmaKm: number
  population: number
  areaKm2: number
  shape: TerritoryShape
  density: DensityGrid[]
  /** Present-day GHS frame */
  present?: boolean
  /** hyde = pre-1975 reconstruction; ghs = GHS-POP (1975+) */
  source?: 'hyde' | 'ghs'
}

export type ReelCatalogEntry = {
  id: string
  name: string
  modernName: string | null
  years: number
  fromYear: number
  toYear: number
}

export type ReelTimeline = {
  id: string
  name: string
  fromYear: number
  toYear: number
  frames: ReelFrame[]
  note?: string
}

export interface GameApi {
  /** Present-day CoM targets that have data built. */
  getMetrics(): Promise<MetricInfo[]>
  /** Fetch a territory to play: a specific one, or a random one (optionally within a category / year). */
  getTerritory(query?: TerritoryQuery): Promise<Territory>
  /** Submit a guess for a territory and get the scored result. Pass `year` for historical rounds. */
  submitGuess(
    territoryId: string,
    guess: LatLon,
    year?: number | null,
    metric?: MetricId | null,
  ): Promise<GuessResult>
  /**
   * List every territory, grouped into categories. With a `year` (one of
   * `getTimeTravelYears`), the catalog as it was on 1 January of that year:
   * its countries, borders, names and population.
   */
  getCatalog(year?: number | null): Promise<Catalog>
  /** One territory with its answer and heat map (in `year`, if given). */
  getCatalogDetail(id: string, year?: number | null, metric?: MetricId | null): Promise<CatalogDetail>
  /** Heat map grids for one present-day metric (catalog heatmap switcher). */
  getCatalogDensity(id: string, metric: MetricId): Promise<{ metric: MetricId; density: DensityGrid[] }>
  /** Low-detail world map for catalog previews (that year's borders, if given). */
  getWorld(year?: number | null): Promise<WorldMap>
  /** Past years the catalog can time travel to, oldest first. */
  getTimeTravelYears(): Promise<number[]>
  /** Low-detail continent outlines for the Continents catalog preview. */
  getContinents(): Promise<WorldMap>
  /** Local reel catalog (disabled on Fly unless REEL_ENABLED). */
  listReels(minYears?: number): Promise<{ territories: ReelCatalogEntry[]; snapshotYears: number[] }>
  /** Multi-year CoM + heatmap timeline for one territory (local reel page). */
  getReel(id: string): Promise<ReelTimeline>
  /** The daily game for a local calendar date (YYYY-MM-DD). */
  getDaily(date: string): Promise<DailyGame>
  /** Record a finished daily total (anon and/or signed-in). Keeps the day's best. */
  submitDailyScore(
    body: { date: string; total: number; rounds: number; anonId?: string },
    accessToken?: string | null,
  ): Promise<DailyScoreResult>
  /** Play count + score buckets for a date. */
  getDailyStats(date: string): Promise<DailyStats>
  /** Signed-in player's past daily totals. */
  getMyScores(accessToken: string): Promise<MyScores>
}

export class ApiError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}
