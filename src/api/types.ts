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

export type MetricId = 'population' | 'forest' | 'lights' | 'cows' | 'capital'

export type DailyKind = 'com' | 'capitals'

export type CapitalPoint = LatLon & { name: string; population?: number | null }

export type CapitalInfo = {
  name: string
  points: CapitalPoint[]
}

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
  /** Closest official capital, when `metric` is capital */
  capitalName?: string | null
  /** Every official capital for this territory (South Africa / Bolivia have more than one) */
  capitals?: CapitalPoint[] | null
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
  /** Present-day capital pin(s). Null for continents and time travel. */
  capital?: CapitalInfo | null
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
  region?: string
  years: number
  fromYear: number
  toYear: number
  /** Present-day country has far overseas land the reel can drop. */
  hasOverseas?: boolean
}

export type ReelTimeline = {
  id: string
  name: string
  fromYear: number
  toYear: number
  frames: ReelFrame[]
  note?: string
  mainland?: boolean
  hasOverseas?: boolean
}

export type ReelPresent = {
  hasOverseas: boolean
  mainland: boolean
  metric: MetricId
  coms: Partial<Record<MetricId, MetricCom>>
  density: DensityGrid[]
}

export type ReelFormat = 'com' | 'change' | 'landuse' | 'urban' | 'tempchange' | 'precipchange' | 'carbonchange' | 'regions'
export type ReelRegionScope = 'world' | 'us'
export type ReelRegionMetric = 'income' | 'population'

export type ReelRegionTimeline = {
  id: string
  name: string
  scope: ReelRegionScope
  metric: ReelRegionMetric
  label: string
  unit: string
  note: string
  fromYear: number
  toYear: number
  min: number
  max: number
  shapes: {
    type: 'FeatureCollection'
    features: {
      type: 'Feature'
      id: string
      properties: { id: string; name: string }
      geometry: TerritoryShape['geometry']
    }[]
  }
  frames: { year: number; values: Record<string, number> }[]
}

export type ReelClimateKind = 'temp' | 'precip' | 'carbon'
export type ReelChangeMode = 'cumulative' | 'step'
export type ReelOverlayKind = 'elevation' | 'temp' | 'precip'

export type ReelLanduseFrame = {
  year: number
  name: string
  shape: TerritoryShape
  density: DensityGrid[]
  croplandKm2: number
  pastureKm2: number
  rangelandKm2: number
  croplandPct: number
  pasturePct: number
  rangelandPct: number
  otherPct: number
}

export type ReelUrbanFrame = {
  year: number
  name: string
  shape: TerritoryShape
  density: DensityGrid[]
  urbanPopulation: number
  ruralPopulation: number
  urbanPct: number
  ruralPct: number
}

export type ReelLayerTimeline<F> = {
  id: string
  name: string
  fromYear: number
  toYear: number
  kind: 'landuse' | 'urban'
  frames: F[]
  note?: string
}

export type ReelLanduseTimeline = ReelLayerTimeline<ReelLanduseFrame>
export type ReelUrbanTimeline = ReelLayerTimeline<ReelUrbanFrame>

export type ReelOverlayPopMean = {
  year: number
  value: number
}

export type ReelOverlay = {
  id: string
  name: string
  kind: ReelOverlayKind
  label: string
  unit: string
  min: number
  max: number
  /** Unweighted mean of the overlay inside the territory. */
  areaMean?: number | null
  /** Population-weighted overlay value for each reel year. */
  popMeans?: ReelOverlayPopMean[]
  density: DensityGrid[]
  note?: string
}

/** One comparison step in a population-change heatmap reel (green = growth, red = decline). */
export type ReelChangeFrame = {
  fromYear: number
  toYear: number
  name: string
  fromPopulation: number
  toPopulation: number
  delta: number
  deltaPct: number
  /** Share of populated cells inside the border that grew (> 0.5 people/km²). */
  grewPct: number
  /** Share of populated cells inside the border that shrank (< -0.5 people/km²). */
  shrankPct: number
  shape: TerritoryShape
  /** Diverging uint8 grids: 0 = unpopulated, 1–127 = decline, 128 = flat, 129–255 = growth. */
  change: DensityGrid[]
}

export type ReelChangeTimeline = {
  id: string
  name: string
  fromYear: number
  toYear: number
  mode: ReelChangeMode
  /** Symmetric density-change ceiling (people/km²) mapped to palette extremes (1 and 255). */
  scaleMax: number
  /** True when the span crosses HYDE (pre-1975) and GHS-POP (1975+). */
  mixedSources: boolean
  frames: ReelChangeFrame[]
}

export type ReelClimateChangeFrame = {
  fromYear: number
  toYear: number
  name: string
  fromMean: number
  toMean: number
  delta: number
  deltaPct: number
  rosePct: number
  fellPct: number
  shape: TerritoryShape
  change: DensityGrid[]
}

export type ReelClimateChangeTimeline = {
  id: string
  name: string
  fromYear: number
  toYear: number
  mode: ReelChangeMode
  kind: ReelClimateKind
  unit: string
  label: string
  scaleMax: number
  frames: ReelClimateChangeFrame[]
  note?: string
  years?: number[]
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
  getReel(id: string, mainland?: boolean): Promise<ReelTimeline>
  /** Present-day CoMs + heat map for reel overlays (local reel page). */
  getReelPresent(id: string, metric?: MetricId, mainland?: boolean): Promise<ReelPresent>
  /** Diverging green/red population-change timeline for one territory (local reel page). */
  getReelChange(
    id: string,
    opts?: { fromYear?: number | null; toYear?: number | null; mode?: ReelChangeMode; mainland?: boolean },
  ): Promise<ReelChangeTimeline>
  /** HYDE land-use timeline (local reel page). */
  getReelLanduse(
    id: string,
    opts?: { fromYear?: number | null; toYear?: number | null; mainland?: boolean },
  ): Promise<ReelLanduseTimeline>
  /** HYDE urban/rural timeline (local reel page). */
  getReelUrban(
    id: string,
    opts?: { fromYear?: number | null; toYear?: number | null; mainland?: boolean },
  ): Promise<ReelUrbanTimeline>
  /** Static elevation or climate overlay (local reel page). */
  getReelOverlay(id: string, kind: ReelOverlayKind, mainland?: boolean): Promise<ReelOverlay>
  /** Diverging temperature or precipitation change timeline (local reel page). */
  getReelClimate(
    id: string,
    kind: Exclude<ReelClimateKind, 'carbon'>,
    opts?: { fromYear?: number | null; toYear?: number | null; mode?: ReelChangeMode; mainland?: boolean },
  ): Promise<ReelClimateChangeTimeline>
  /** Diverging fossil CO2 change timeline (local reel page). */
  getReelCarbon(
    id: string,
    opts?: { fromYear?: number | null; toYear?: number | null; mode?: ReelChangeMode; mainland?: boolean },
  ): Promise<ReelClimateChangeTimeline>
  /** Per-country or per-state choropleth timeline (local reel page). */
  getReelRegions(scope: ReelRegionScope, metric: ReelRegionMetric): Promise<ReelRegionTimeline>
  /** The daily game for a local calendar date (YYYY-MM-DD). */
  getDaily(date: string, game?: DailyKind): Promise<DailyGame>
  /** Record a finished daily total (anon and/or signed-in). Keeps the day's best. */
  submitDailyScore(
    body: { date: string; total: number; rounds: number; anonId?: string; game?: DailyKind },
    accessToken?: string | null,
  ): Promise<DailyScoreResult>
  /** Play count + score buckets for a date. */
  getDailyStats(date: string, game?: DailyKind): Promise<DailyStats>
  /** Signed-in player's past daily totals. */
  getMyScores(accessToken: string, game?: DailyKind): Promise<MyScores>
}

export class ApiError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}
