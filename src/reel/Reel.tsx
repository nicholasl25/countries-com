import {
  CheckCircle2,
  Download,
  Eye,
  Film,
  LogIn,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import {
  api,
  type DensityGrid,
  type MetricId,
  type MetricCom,
  type ReelCatalogEntry,
  type ReelChangeMode,
  type ReelChangeTimeline,
  type ReelClimateChangeTimeline,
  type ReelFormat,
  type ReelLanduseTimeline,
  type ReelOverlay,
  type ReelOverlayKind,
  type ReelRegionMetric,
  type ReelRegionScope,
  type ReelRegionTimeline,
  type ReelTimeline,
  type ReelUrbanTimeline,
} from '../api'
import { ChangeReelPlayer } from './ChangeReelPlayer'
import { LayerReelPlayer } from './LayerReelPlayer'
import { CatalogHeatPicker, CatalogMetricControls } from '../components/MetricPicker'
import { ReelPlayer } from './ReelPlayer'
import { RegionReelPlayer } from './RegionReelPlayer'
import { METRIC_ORDER, METRICS } from '../metrics'
import type { ReelOverlayCom } from './reelIcons'
import { navigate } from '../router'
import './styles.css'

type Props = {
  id: string | null
  mainland?: boolean
  autoRecord?: boolean
}

function yearParam(name: string): number | null {
  const value = Number(new URLSearchParams(window.location.search).get(name))
  return Number.isFinite(value) && value >= 1000 ? value : null
}

function formatParam(): ReelFormat {
  const value = new URLSearchParams(window.location.search).get('format')
  if (
    value === 'change' ||
    value === 'landuse' ||
    value === 'urban' ||
    value === 'tempchange' ||
    value === 'precipchange' ||
    value === 'carbonchange' ||
    value === 'regions'
  ) {
    return value
  }
  return 'com'
}

function metricParam(): ReelRegionMetric {
  return new URLSearchParams(window.location.search).get('metric') === 'population' ? 'population' : 'income'
}

function regionScope(id: string | null): ReelRegionScope {
  return id === 'us' ? 'us' : 'world'
}

function isRegionScope(id: string | null): boolean {
  return id === 'world' || id === 'us'
}

function writeStudioSearch(format: ReelFormat, metric: ReelRegionMetric) {
  const url = new URL(window.location.href)
  if (format === 'com') url.searchParams.delete('format')
  else url.searchParams.set('format', format)
  if (format === 'regions') url.searchParams.set('metric', metric)
  else url.searchParams.delete('metric')
  window.history.replaceState(null, '', url)
}

const CLIMATE_YEARS = [1910, 1920, 1930, 1940, 1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020, 2024]
const CARBON_YEARS = [2000, 2002, 2004, 2006, 2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024]

const REEL_FORMATS: { id: ReelFormat; label: string }[] = [
  { id: 'com', label: 'CoM migration' },
  { id: 'change', label: 'Population change' },
  { id: 'tempchange', label: 'Temperature change' },
  { id: 'precipchange', label: 'Precipitation change' },
  { id: 'carbonchange', label: 'Carbon' },
  { id: 'landuse', label: 'Land use' },
  { id: 'urban', label: 'Urban / rural' },
  { id: 'regions', label: 'Region map' },
]

function isClimateChangeFormat(format: ReelFormat): format is 'tempchange' | 'precipchange' {
  return format === 'tempchange' || format === 'precipchange'
}

function isFieldChangeFormat(format: ReelFormat): format is 'tempchange' | 'precipchange' | 'carbonchange' {
  return isClimateChangeFormat(format) || format === 'carbonchange'
}

function overlayParam(): ReelOverlayKind | null {
  const value = new URLSearchParams(window.location.search).get('overlay')
  if (value === 'elevation' || value === 'temp' || value === 'precip') return value
  return null
}

function changeModeParam(): ReelChangeMode {
  return new URLSearchParams(window.location.search).get('mode') === 'step' ? 'step' : 'cumulative'
}

type RecordingFolder = 'raw' | 'composed' | 'posted'

type RawRecording = {
  filename: string
  bytes: number
  mtime: number
  folder?: RecordingFolder
  draft: {
    territoryId?: string
    displayName?: string
    fromYear?: number | null
    toYear?: number | null
    title: string
    description: string
    privacy: 'public' | 'unlisted' | 'private'
  }
}

type StageFile = {
  filename: string
  bytes: number
  mtime: number
  folder: RecordingFolder
}

type ValidateReport = {
  ok?: boolean
  durationSec?: number
  width?: number
  height?: number
  errors?: string[]
  warnings?: string[]
  error?: string
}

type WatchTarget = {
  folder: RecordingFolder
  filename: string
  mtime: number
}

function recordingUrl(folder: RecordingFolder, filename: string, mtime?: number, download = false): string {
  const params = new URLSearchParams()
  if (mtime) params.set('t', String(mtime))
  if (download) params.set('download', '1')
  const qs = params.toString()
  return `/api/reel/recordings/${folder}/${encodeURIComponent(filename)}${qs ? `?${qs}` : ''}`
}

type YtAuthStatus = {
  source: 'local' | 'arena' | 'custom' | 'missing'
  hasToken: boolean
  hasEnv: boolean
}

type YtAuthFlow = {
  state: 'idle' | 'waiting' | 'ok' | 'error'
  error?: string | null
  auth?: YtAuthStatus
}

type PostResult = {
  videoId?: string
  shortsUrl?: string
  studioUrl?: string
  privacy?: string
}

async function saveRecording(blob: Blob, filename: string): Promise<{ filename: string; path: string } | null> {
  const body = new FormData()
  body.append('file', blob, filename)
  const res = await fetch('/api/reel/save', { method: 'POST', body })
  if (!res.ok) return null
  const data = (await res.json()) as { filename?: string; path?: string }
  if (!data.filename || !data.path) return null
  return { filename: data.filename, path: data.path }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Lowercase without accents, so "quebec" finds "Québec". */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
}

/** Same ranking idea as the catalog search. */
function searchTerritories(territories: ReelCatalogEntry[], query: string): ReelCatalogEntry[] {
  const q = normalize(query.trim())
  if (!q) return territories
  const rankName = (text: string) => {
    const name = normalize(text)
    if (name.startsWith(q)) return 0
    if (name.split(/[\s-]+/).some((word) => word.startsWith(q))) return 1
    if (name.includes(q)) return 2
    return -1
  }
  const rank = (t: ReelCatalogEntry) => {
    const ranks = [t.name, t.modernName, t.id.replace(/-/g, ' ')]
      .flatMap((n) => (n ? [rankName(n)] : []))
      .filter((r) => r >= 0)
    if (ranks.length) return Math.min(...ranks)
    return -1
  }
  return territories
    .map((t) => ({ t, r: rank(t) }))
    .filter(({ r }) => r >= 0)
    .sort((a, b) => a.r - b.r || a.t.name.localeCompare(b.t.name))
    .map(({ t }) => t)
}

/**
 * Local-only CoM migration reel studio. Gated by `import.meta.env.DEV` in App —
 * production builds never mount this page.
 */
export function Reel({ id, mainland = false, autoRecord = false }: Props) {
  const [catalog, setCatalog] = useState<ReelCatalogEntry[] | null>(null)
  const [timeline, setTimeline] = useState<ReelTimeline | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [fromYear, setFromYear] = useState<number | null>(yearParam('from'))
  const [toYear, setToYear] = useState<number | null>(yearParam('to'))
  const [lastExport, setLastExport] = useState<string | null>(null)
  const [savedPath, setSavedPath] = useState<string | null>(null)

  const [recordings, setRecordings] = useState<RawRecording[]>([])
  const [composed, setComposed] = useState<StageFile[]>([])
  const [posted, setPosted] = useState<StageFile[]>([])
  const [ytAuth, setYtAuth] = useState<YtAuthStatus | null>(null)
  const [authWaiting, setAuthWaiting] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const [authMsg, setAuthMsg] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<string>('')
  const selectedFileRef = useRef<string>('')
  const [postTitle, setPostTitle] = useState('')
  const [postDesc, setPostDesc] = useState('')
  const [postPrivacy, setPostPrivacy] = useState<'public' | 'unlisted' | 'private'>('public')
  const [posting, setPosting] = useState(false)
  const [postError, setPostError] = useState<string | null>(null)
  const [postResult, setPostResult] = useState<PostResult | null>(null)
  const [watching, setWatching] = useState<WatchTarget | null>(null)
  const [pipelineBusy, setPipelineBusy] = useState<string | null>(null)
  const [pipelineMsg, setPipelineMsg] = useState<string | null>(null)
  const [pipelineError, setPipelineError] = useState<string | null>(null)
  const [validateReport, setValidateReport] = useState<ValidateReport | null>(null)

  const [available, setAvailable] = useState<MetricId[]>(['population'])
  const [format, setFormat] = useState<ReelFormat>(() => (isRegionScope(id) ? 'regions' : formatParam()))
  const [regionMetric, setRegionMetric] = useState<ReelRegionMetric>(metricParam)
  const [regionTimeline, setRegionTimeline] = useState<ReelRegionTimeline | null>(null)
  const [regionLoading, setRegionLoading] = useState(false)
  const [regionError, setRegionError] = useState<string | null>(null)
  const [changeMode, setChangeMode] = useState<ReelChangeMode>(changeModeParam)
  const [changeTimeline, setChangeTimeline] = useState<ReelChangeTimeline | null>(null)
  const [climateTimeline, setClimateTimeline] = useState<ReelClimateChangeTimeline | null>(null)
  const [changeLoading, setChangeLoading] = useState(false)
  const [changeError, setChangeError] = useState<string | null>(null)
  const [landuseTimeline, setLanduseTimeline] = useState<ReelLanduseTimeline | null>(null)
  const [urbanTimeline, setUrbanTimeline] = useState<ReelUrbanTimeline | null>(null)
  const [layerLoading, setLayerLoading] = useState(false)
  const [layerError, setLayerError] = useState<string | null>(null)
  const [overlayKind, setOverlayKind] = useState<ReelOverlayKind | null>(overlayParam)
  const [includeEndCard, setIncludeEndCard] = useState(true)
  const [overlay, setOverlay] = useState<ReelOverlay | null>(null)
  const [overlayError, setOverlayError] = useState<string | null>(null)
  const [heatMetric, setHeatMetric] = useState<MetricId>('population')
  const [visibleComs, setVisibleComs] = useState<Set<MetricId>>(
    () => new Set(overlayParam() ? [] : ['population']),
  )
  const [coms, setComs] = useState<Partial<Record<MetricId, MetricCom>> | null>(null)
  const [heatDensity, setHeatDensity] = useState<DensityGrid[] | null>(null)
  const [overlayDensity, setOverlayDensity] = useState<Partial<Record<MetricId, DensityGrid[]>>>({})

  useEffect(() => {
    let live = true
    api
      .listReels(5)
      .then((r) => {
        if (live) setCatalog(r.territories)
      })
      .catch((err: unknown) => {
        if (live) setError(err instanceof Error ? err.message : 'Could not load reel catalog.')
      })
    api
      .getMetrics()
      .then((list) => {
        if (live) setAvailable(list.map((m) => m.id as MetricId))
      })
      .catch(() => {
        if (live) setAvailable(['population'])
      })
    return () => {
      live = false
    }
  }, [])

  const applyDraft = useCallback((rec: RawRecording | undefined) => {
    if (!rec) {
      setPostTitle('')
      setPostDesc('')
      setPostPrivacy('public')
      return
    }
    setPostTitle(rec.draft.title)
    setPostDesc(rec.draft.description)
    setPostPrivacy(rec.draft.privacy || 'public')
  }, [])

  const refreshRecordings = useCallback(
    async (preferFilename?: string) => {
      try {
        const res = await fetch('/api/reel/recordings')
        if (!res.ok) return
        const data = (await res.json()) as {
          auth?: YtAuthStatus
          recordings?: RawRecording[]
          composed?: StageFile[]
          posted?: StageFile[]
        }
        const list = data.recordings ?? []
        setRecordings(list)
        setComposed(data.composed ?? [])
        setPosted(data.posted ?? [])
        if (data.auth) setYtAuth(data.auth)
        const prev = selectedFileRef.current
        const target =
          (preferFilename && list.find((r) => r.filename === preferFilename)) ||
          list.find((r) => r.filename === prev) ||
          list[0]
        if (target) {
          selectedFileRef.current = target.filename
          setSelectedFile(target.filename)
          if (preferFilename === target.filename || target.filename !== prev) {
            applyDraft(target)
          }
        } else {
          selectedFileRef.current = ''
          setSelectedFile('')
          applyDraft(undefined)
        }
      } catch {
        /* ignore */
      }
    },
    [applyDraft],
  )

  useEffect(() => {
    void refreshRecordings()
  }, [refreshRecordings])

  useEffect(() => {
    if (!authWaiting) return
    let live = true
    const tick = async () => {
      try {
        const res = await fetch('/api/reel/auth')
        if (!res.ok || !live) return
        const data = (await res.json()) as YtAuthFlow
        if (!live) return
        if (data.auth) setYtAuth(data.auth)
        if (data.state === 'waiting') return
        setAuthWaiting(false)
        if (data.state === 'ok' || data.auth?.hasToken) {
          setAuthError(null)
          setAuthMsg('YouTube sign-in saved.')
          void refreshRecordings()
        } else if (data.state === 'error') {
          setAuthMsg(null)
          setAuthError(data.error || 'YouTube sign-in did not finish.')
        }
      } catch {
        /* keep waiting; the next poll can recover */
      }
    }
    const id = window.setInterval(() => void tick(), 1000)
    void tick()
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [authWaiting, refreshRecordings])

  async function startReauth() {
    setAuthError(null)
    setAuthMsg(null)
    try {
      const res = await fetch('/api/reel/auth', { method: 'POST' })
      const data = (await res.json()) as YtAuthFlow & { detail?: string }
      if (!res.ok) {
        setAuthError(data.detail || 'Could not start YouTube sign-in.')
        return
      }
      if (data.auth) setYtAuth(data.auth)
      if (data.state === 'waiting') setAuthWaiting(true)
      else if (data.state === 'error') setAuthError(data.error || 'YouTube sign-in did not finish.')
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Could not start YouTube sign-in.')
    }
  }

  async function cancelReauth() {
    try {
      const res = await fetch('/api/reel/auth/cancel', { method: 'POST' })
      const data = (await res.json()) as YtAuthFlow
      if (data.auth) setYtAuth(data.auth)
    } catch {
      /* the waiting poll stops either way */
    }
    setAuthWaiting(false)
    setAuthMsg(null)
  }

  useEffect(() => {
    if (!id || format === 'regions' || isRegionScope(id)) {
      setTimeline(null)
      if (format === 'regions' || isRegionScope(id)) setError(null)
      return
    }
    let live = true
    setError(null)
    setTimeline(null)
    api
      .getReel(id, mainland)
      .then((t) => {
        if (live) setTimeline(t)
      })
      .catch((err: unknown) => {
        if (!live) return
        setTimeline(null)
        setError(err instanceof Error ? err.message : 'Could not load timeline.')
      })
    return () => {
      live = false
    }
  }, [id, mainland, format])

  useEffect(() => {
    setFromYear(yearParam('from'))
    setToYear(yearParam('to'))
    setLastExport(null)
    setSavedPath(null)
  }, [id])

  // Present-day CoMs for overlay toggles (forest / lights / cows).
  useEffect(() => {
    if (!id || format === 'regions' || isRegionScope(id)) {
      setComs(null)
      setOverlayDensity({})
      return
    }
    let live = true
    api
      .getReelPresent(id, 'population', mainland)
      .then((d) => {
        if (!live) return
        setComs(d.coms)
        if (d.coms) {
          const withData = METRIC_ORDER.filter((m) => d.coms?.[m])
          setAvailable((prev) => Array.from(new Set([...prev, ...withData])))
          setVisibleComs((prev) => {
            const next = new Set([...prev].filter((m) => m === 'population' || d.coms?.[m]))
            if (next.size === 0 && !overlayKind) next.add('population')
            return next
          })
        }
      })
      .catch(() => {
        if (live) {
          setComs(null)
          setOverlayDensity({})
        }
      })
    return () => {
      live = false
    }
  }, [id, overlayKind, mainland, format])

  // Fetch present-day grids only when the user enables an overlay CoM.
  useEffect(() => {
    if (!id || !coms) return
    const needed = [...visibleComs].filter(
      (m) => m !== 'population' && coms[m] && !(m in overlayDensity),
    )
    if (!needed.length) return
    let live = true
    Promise.all(
      needed.map((m) =>
        api
          .getReelPresent(id, m, mainland)
          .then((r) => [m, r.density] as const)
          .catch(() => [m, [] as DensityGrid[]] as const),
      ),
    ).then((entries) => {
      if (live) setOverlayDensity((prev) => ({ ...prev, ...Object.fromEntries(entries) }))
    })
    return () => {
      live = false
    }
  }, [id, coms, visibleComs, overlayDensity, mainland])

  // Non-population heat maps are present-day only.
  useEffect(() => {
    if (!id || heatMetric === 'population' || format === 'regions' || isRegionScope(id)) {
      setHeatDensity(null)
      return
    }
    let live = true
    api
      .getReelPresent(id, heatMetric, mainland)
      .then((r) => {
        if (live) setHeatDensity(r.density)
      })
      .catch(() => {
        if (live) setHeatDensity([])
      })
    return () => {
      live = false
    }
  }, [id, heatMetric, mainland, format])

  const popYears = timeline?.id === id ? timeline.frames.map((f) => f.year) : []
  const layerYears =
    format === 'landuse' && landuseTimeline?.id === id
      ? landuseTimeline.frames.map((f) => f.year)
      : format === 'urban' && urbanTimeline?.id === id
        ? urbanTimeline.frames.map((f) => f.year)
        : []
  const regionYears =
    format === 'regions' && regionTimeline && regionTimeline.scope === regionScope(id)
      ? regionTimeline.frames.map((f) => f.year)
      : []
  const frameYears =
    format === 'regions'
      ? regionYears
      : format === 'landuse' || format === 'urban'
      ? layerYears
      : format === 'carbonchange'
        ? (climateTimeline?.id === id && climateTimeline.kind === 'carbon' && climateTimeline.years?.length
            ? climateTimeline.years
            : CARBON_YEARS)
        : isClimateChangeFormat(format)
          ? (climateTimeline?.id === id && climateTimeline.years?.length ? climateTimeline.years : CLIMATE_YEARS)
          : popYears
  const defaultChangeStart = useMemo(() => {
    const ghsYears = popYears.filter((y) => y >= 1975)
    return ghsYears.length >= 2 ? ghsYears[0] : (popYears[0] ?? null)
  }, [popYears])
  const startYear = fromYear ?? (format === 'change' ? defaultChangeStart : (frameYears[0] ?? null))
  const endYear = toYear ?? frameYears[frameYears.length - 1] ?? null
  useEffect(() => {
    if (!frameYears.length) return
    if (fromYear != null && !frameYears.includes(fromYear)) setFromYear(frameYears[0])
    if (toYear != null && !frameYears.includes(toYear)) setToYear(frameYears[frameYears.length - 1])
  }, [frameYears, fromYear, toYear])
  const activeTimeline = useMemo(() => {
    if (!id || !timeline || timeline.id !== id || startYear == null || endYear == null) return null
    const lo = Math.min(startYear, endYear)
    const hi = Math.max(startYear, endYear)
    const frames = timeline.frames.filter((f) => f.year >= lo && f.year <= hi)
    if (frames.length < 2) return null
    return {
      ...timeline,
      frames,
      fromYear: frames[0].year,
      toYear: frames[frames.length - 1].year,
    }
  }, [id, timeline, startYear, endYear])

  // Load diverging green/red population-change timeline when in change format.
  useEffect(() => {
    if (format !== 'change' || !activeTimeline) {
      setChangeTimeline(null)
      if (!isFieldChangeFormat(format)) {
        setChangeLoading(false)
        setChangeError(null)
      }
      return
    }
    let live = true
    setChangeLoading(true)
    setChangeError(null)
    api
      .getReelChange(activeTimeline.id, {
        fromYear: activeTimeline.fromYear,
        toYear: activeTimeline.toYear,
        mode: changeMode,
        mainland,
      })
      .then((data) => {
        if (!live) return
        setChangeTimeline(data)
        setChangeLoading(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setChangeTimeline(null)
        setChangeLoading(false)
        setChangeError(err instanceof Error ? err.message : 'Could not compute population change.')
      })
    return () => {
      live = false
    }
  }, [format, activeTimeline, changeMode, mainland])

  useEffect(() => {
    if (!isFieldChangeFormat(format) || !id || isRegionScope(id) || startYear == null || endYear == null) {
      setClimateTimeline(null)
      if (format !== 'change') {
        setChangeLoading(false)
        setChangeError(null)
      }
      return
    }
    let live = true
    setChangeLoading(true)
    setChangeError(null)
    const opts = {
      fromYear: Math.min(startYear, endYear),
      toYear: Math.max(startYear, endYear),
      mode: changeMode,
      mainland,
    }
    const req =
      format === 'carbonchange'
        ? api.getReelCarbon(id, opts)
        : api.getReelClimate(id, format === 'tempchange' ? 'temp' : 'precip', opts)
    req
      .then((data) => {
        if (!live) return
        setClimateTimeline(data)
        setChangeLoading(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setClimateTimeline(null)
        setChangeLoading(false)
        setChangeError(
          err instanceof Error
            ? err.message
            : format === 'carbonchange'
              ? 'Could not compute carbon change.'
              : 'Could not compute climate change.',
        )
      })
    return () => {
      live = false
    }
  }, [format, id, startYear, endYear, changeMode, mainland])

  useEffect(() => {
    if ((format !== 'landuse' && format !== 'urban') || !id || isRegionScope(id)) {
      setLanduseTimeline(null)
      setUrbanTimeline(null)
      setLayerLoading(false)
      setLayerError(null)
      return
    }
    let live = true
    setLayerLoading(true)
    setLayerError(null)
    const req = format === 'landuse' ? api.getReelLanduse(id, { mainland }) : api.getReelUrban(id, { mainland })
    req
      .then((data) => {
        if (!live) return
        if (format === 'landuse') setLanduseTimeline(data as ReelLanduseTimeline)
        else setUrbanTimeline(data as ReelUrbanTimeline)
        setLayerLoading(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setLanduseTimeline(null)
        setUrbanTimeline(null)
        setLayerLoading(false)
        setLayerError(err instanceof Error ? err.message : 'Could not load this map layer.')
      })
    return () => {
      live = false
    }
  }, [format, id, mainland])

  useEffect(() => {
    if (format !== 'regions') {
      setRegionTimeline(null)
      setRegionLoading(false)
      setRegionError(null)
      return
    }
    const scope = regionScope(id)
    if (id !== scope) {
      navigate({ page: 'reel', id: scope })
      return
    }
    let live = true
    setRegionLoading(true)
    setRegionError(null)
    api
      .getReelRegions(scope, regionMetric)
      .then((data) => {
        if (!live) return
        setRegionTimeline(data)
        setRegionLoading(false)
      })
      .catch((err: unknown) => {
        if (!live) return
        setRegionTimeline(null)
        setRegionLoading(false)
        setRegionError(err instanceof Error ? err.message : 'Could not load the region map.')
      })
    return () => {
      live = false
    }
  }, [format, id, regionMetric])

  useEffect(() => {
    if (format !== 'com' || !id || !overlayKind || isRegionScope(id)) {
      setOverlay(null)
      setOverlayError(null)
      return
    }
    let live = true
    setOverlayError(null)
    api
      .getReelOverlay(id, overlayKind, mainland)
      .then((data) => {
        if (live) setOverlay(data)
      })
      .catch((err: unknown) => {
        if (!live) return
        setOverlay(null)
        setOverlayError(err instanceof Error ? err.message : 'Could not load overlay.')
      })
    return () => {
      live = false
    }
  }, [format, id, overlayKind, mainland])

  const activeLanduse = useMemo(() => {
    if (format !== 'landuse' || !landuseTimeline || landuseTimeline.id !== id || startYear == null || endYear == null) {
      return null
    }
    const lo = Math.min(startYear, endYear)
    const hi = Math.max(startYear, endYear)
    const frames = landuseTimeline.frames.filter((f) => f.year >= lo && f.year <= hi)
    if (frames.length < 2) return null
    return { ...landuseTimeline, frames, fromYear: frames[0].year, toYear: frames[frames.length - 1].year }
  }, [format, landuseTimeline, id, startYear, endYear])

  const activeUrban = useMemo(() => {
    if (format !== 'urban' || !urbanTimeline || urbanTimeline.id !== id || startYear == null || endYear == null) {
      return null
    }
    const lo = Math.min(startYear, endYear)
    const hi = Math.max(startYear, endYear)
    const frames = urbanTimeline.frames.filter((f) => f.year >= lo && f.year <= hi)
    if (frames.length < 2) return null
    return { ...urbanTimeline, frames, fromYear: frames[0].year, toYear: frames[frames.length - 1].year }
  }, [format, urbanTimeline, id, startYear, endYear])

  const activeRegion = useMemo(() => {
    if (
      format !== 'regions' ||
      !regionTimeline ||
      regionTimeline.scope !== regionScope(id) ||
      startYear == null ||
      endYear == null
    ) {
      return null
    }
    const lo = Math.min(startYear, endYear)
    const hi = Math.max(startYear, endYear)
    const frames = regionTimeline.frames.filter((f) => f.year >= lo && f.year <= hi)
    if (frames.length < 2) return null
    return { ...regionTimeline, frames, fromYear: frames[0].year, toYear: frames[frames.length - 1].year }
  }, [format, regionTimeline, id, startYear, endYear])

  const overlays = useMemo<ReelOverlayCom[]>(() => {
    if (!coms) return []
    const out: ReelOverlayCom[] = []
    for (const m of METRIC_ORDER) {
      if (m === 'population') continue
      const c = coms[m]
      if (!c) continue
      out.push({
        id: m,
        label: METRICS[m].label,
        comColor: METRICS[m].comColor,
        trueCom: c.trueCom,
        density: overlayDensity[m] ?? null,
      })
    }
    return out
  }, [coms, overlayDensity])

  const missing = useMemo(() => {
    if (!coms) return new Set<MetricId>()
    return new Set(METRIC_ORDER.filter((m) => coms[m] === null))
  }, [coms])

  const heatAvailable = useMemo(() => {
    // Population always (historical). Other heats only when this territory has data.
    return METRIC_ORDER.filter((m) => m === 'population' || (coms && coms[m]))
  }, [coms])

  const filtered = useMemo(() => {
    if (!catalog) return []
    return searchTerritories(catalog, query)
  }, [catalog, query])

  async function readApiError(res: Response, fallback: string): Promise<string> {
    const data = (await res.json().catch(() => null)) as { error?: string; detail?: string } | null
    return data?.error || data?.detail || fallback
  }

  function watchClip(folder: RecordingFolder, filename: string, mtime: number) {
    setWatching({ folder, filename, mtime })
    setPipelineError(null)
  }

  async function deleteClip(folder: RecordingFolder, filename: string) {
    setPipelineBusy(`delete:${folder}:${filename}`)
    setPipelineError(null)
    setPipelineMsg(null)
    try {
      const res = await fetch(`/api/reel/recordings/${folder}/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        setPipelineError(await readApiError(res, 'Could not delete recording.'))
        return
      }
      if (watching?.folder === folder && watching.filename === filename) setWatching(null)
      if (folder === 'raw' && selectedFile === filename) setValidateReport(null)
      setPipelineMsg(`Deleted ${filename}`)
      await refreshRecordings()
    } catch (err: unknown) {
      setPipelineError(err instanceof Error ? err.message : 'Could not delete recording.')
    } finally {
      setPipelineBusy(null)
    }
  }

  async function resetCaption() {
    if (!selectedFile || posting || pipelineBusy) return
    setPipelineBusy('caption')
    setPipelineError(null)
    try {
      const res = await fetch(`/api/reel/recordings/${encodeURIComponent(selectedFile)}/caption`, {
        method: 'POST',
      })
      if (!res.ok) {
        setPipelineError(await readApiError(res, 'Could not generate a new caption.'))
        return
      }
      const data = (await res.json()) as { draft?: RawRecording['draft'] }
      if (!data.draft) {
        setPipelineError('Could not generate a new caption.')
        return
      }
      const draft = data.draft
      setRecordings((list) =>
        list.map((rec) => (rec.filename === selectedFile ? { ...rec, draft: { ...rec.draft, ...draft } } : rec)),
      )
      setPostTitle(draft.title)
      setPostDesc(draft.description)
      if (draft.privacy) setPostPrivacy(draft.privacy)
    } catch (err: unknown) {
      setPipelineError(err instanceof Error ? err.message : 'Could not generate a new caption.')
    } finally {
      setPipelineBusy(null)
    }
  }

  async function validateSelected() {
    if (!selectedFile || pipelineBusy) return
    setPipelineBusy('validate')
    setPipelineError(null)
    setPipelineMsg(null)
    setValidateReport(null)
    try {
      const res = await fetch(`/api/reel/recordings/${encodeURIComponent(selectedFile)}/validate?folder=raw`, {
        method: 'POST',
      })
      if (!res.ok) {
        setPipelineError(await readApiError(res, 'Validate failed.'))
        return
      }
      const report = (await res.json()) as ValidateReport
      setValidateReport(report)
      setPipelineMsg(report.ok ? `Valid Short: ${selectedFile}` : `Validation failed: ${selectedFile}`)
    } catch (err: unknown) {
      setPipelineError(err instanceof Error ? err.message : 'Validate failed.')
    } finally {
      setPipelineBusy(null)
    }
  }

  async function convertSelected() {
    if (!selectedFile || pipelineBusy) return
    setPipelineBusy('convert')
    setPipelineError(null)
    setPipelineMsg(null)
    try {
      const res = await fetch(`/api/reel/recordings/${encodeURIComponent(selectedFile)}/convert`, {
        method: 'POST',
      })
      if (!res.ok) {
        setPipelineError(await readApiError(res, 'Convert failed.'))
        return
      }
      const data = (await res.json()) as { filename?: string }
      setPipelineMsg(data.filename ? `Converted to reel/recordings/composed/${data.filename}` : 'Converted.')
      await refreshRecordings()
    } catch (err: unknown) {
      setPipelineError(err instanceof Error ? err.message : 'Convert failed.')
    } finally {
      setPipelineBusy(null)
    }
  }

  function toggleCom(metric: MetricId) {
    if (missing.has(metric)) return
    setVisibleComs((prev) => {
      const next = new Set(prev)
      if (next.has(metric)) {
        if (next.size === 1 && !overlayKind) return next // keep at least one unless an overlay is the focus
        next.delete(metric)
      } else {
        next.add(metric)
      }
      return next
    })
  }

  function chooseOverlay(kind: ReelOverlayKind | null) {
    setOverlayKind(kind)
    if (kind) setVisibleComs(new Set())
    else setVisibleComs((prev) => (prev.size ? prev : new Set(['population'])))
  }

  function openFirstMatch(event?: FormEvent | KeyboardEvent) {
    event?.preventDefault()
    const first = filtered[0]
    if (first) navigate({ page: 'reel', id: first.id, mainland: Boolean(mainland) && Boolean(first.hasOverseas) })
  }

  function openTerritory(entry: ReelCatalogEntry) {
    navigate({ page: 'reel', id: entry.id, mainland: Boolean(mainland) && Boolean(entry.hasOverseas) })
  }

  function chooseFormat(next: ReelFormat) {
    setFormat(next)
    writeStudioSearch(next, regionMetric)
    if (next === 'regions') {
      const scope = regionScope(id)
      if (id !== scope) navigate({ page: 'reel', id: scope })
      return
    }
    if (isRegionScope(id)) navigate({ page: 'reel', id: null })
  }

  function chooseRegionMetric(next: ReelRegionMetric) {
    setRegionMetric(next)
    writeStudioSearch('regions', next)
  }

  function chooseRegionScope(next: ReelRegionScope) {
    navigate({ page: 'reel', id: next })
  }

  const selected = catalog?.find((t) => t.id === id) ?? null
  const showMainland = Boolean(selected?.hasOverseas || timeline?.hasOverseas)

  // Remount only when heat data changes; CoM toggles update live via layers prop.
  const heatMountKey = `${heatMetric}-${heatDensity?.length ?? 0}-${overlayKind ?? 'off'}-${overlay?.density.length ?? 0}-${mainland ? 'mainland' : 'full'}`

  return (
    <section className="reel-page rise">
      <header className="reel-header">
        <p className="reel-kicker">Local only · not in web deploy</p>
        <h1 className="reel-title">
          {format === 'change'
            ? 'Population change reel'
            : format === 'tempchange'
              ? 'Temperature change reel'
            : format === 'precipchange'
              ? 'Precipitation change reel'
              : format === 'carbonchange'
                ? 'Carbon reel'
                : format === 'landuse'
                  ? 'Land use reel'
                  : format === 'urban'
                    ? 'Urban / rural reel'
                    : format === 'regions'
                      ? 'Region map reel'
                      : 'CoM migration reel'}
        </h1>
        <p className="reel-lede">
          {format === 'change'
            ? 'Green/red heat map of population growth and decline across years. '
            : format === 'tempchange'
              ? 'Blue marks cooling and red marks warming across decades. '
            : format === 'precipchange'
              ? 'Tan marks drier decades and blue marks wetter decades. '
              : format === 'carbonchange'
                ? 'Green marks lower fossil CO2 and rust marks higher fossil CO2. '
                : format === 'landuse'
                  ? 'HYDE cropland, pasture, and rangeland. '
                  : format === 'urban'
                    ? 'HYDE urban and rural population split. '
                    : format === 'regions'
                      ? 'One color per country or state, with borders, across years. '
                      : 'Heat map + center-of-mass path across decades. '}
          Record a 9:16 Short, then post with <code>reel/pipeline/scripts/post_reel.py</code>.
        </p>
      </header>

      <div className="reel-layout">
        <aside className="reel-options">
          <details className="reel-acc" name="reel-options" open>
            <summary>
              <span className="reel-acc-label">Video</span>
              <span className="reel-acc-value">
                {REEL_FORMATS.find((item) => item.id === format)?.label}
                {format === 'regions' ? ` · ${regionMetric === 'income' ? 'Income' : 'Population'}` : ''}
                {format === 'change' || isFieldChangeFormat(format)
                  ? ` · ${changeMode === 'step' ? 'Each step' : 'Cumulative'}`
                  : ''}
                {includeEndCard ? '' : ' · no end card'}
              </span>
            </summary>
            <div className="reel-acc-body">
              <div className="reel-opt-field">
                <span className="reel-opt-label">Kind</span>
                <label className="reel-format-pick">
                  <span className="visually-hidden">Reel format</span>
                  <select value={format} onChange={(e) => chooseFormat(e.target.value as ReelFormat)}>
                    {REEL_FORMATS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {format === 'regions' && (
                <div className="reel-opt-field">
                  <span className="reel-opt-label">Metric</span>
                  <div className="reel-seg" role="group" aria-label="Region metric">
                    <button
                      type="button"
                      className={`reel-seg-btn${regionMetric === 'income' ? ' is-active' : ''}`}
                      aria-pressed={regionMetric === 'income'}
                      onClick={() => chooseRegionMetric('income')}
                    >
                      Income
                    </button>
                    <button
                      type="button"
                      className={`reel-seg-btn${regionMetric === 'population' ? ' is-active' : ''}`}
                      aria-pressed={regionMetric === 'population'}
                      onClick={() => chooseRegionMetric('population')}
                    >
                      Population
                    </button>
                  </div>
                </div>
              )}
              {(format === 'change' || isFieldChangeFormat(format)) && (
                <div className="reel-opt-field">
                  <span className="reel-opt-label">Compare</span>
                  <div className="reel-seg" role="group" aria-label="Change comparison mode">
                    <button
                      type="button"
                      className={`reel-seg-btn${changeMode === 'cumulative' ? ' is-active' : ''}`}
                      aria-pressed={changeMode === 'cumulative'}
                      onClick={() => setChangeMode('cumulative')}
                    >
                      Cumulative
                    </button>
                    <button
                      type="button"
                      className={`reel-seg-btn${changeMode === 'step' ? ' is-active' : ''}`}
                      aria-pressed={changeMode === 'step'}
                      onClick={() => setChangeMode('step')}
                    >
                      Each step
                    </button>
                  </div>
                </div>
              )}
              <div className="reel-opt-field">
                <span className="reel-opt-label">End card</span>
                <div className="reel-seg" role="group" aria-label="End card">
                  <button
                    type="button"
                    className={`reel-seg-btn${includeEndCard ? ' is-active' : ''}`}
                    aria-pressed={includeEndCard}
                    onClick={() => setIncludeEndCard(true)}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    className={`reel-seg-btn${includeEndCard ? '' : ' is-active'}`}
                    aria-pressed={!includeEndCard}
                    onClick={() => setIncludeEndCard(false)}
                  >
                    Off
                  </button>
                </div>
              </div>
            </div>
          </details>

          <details className="reel-acc" name="reel-options">
            <summary>
              <span className="reel-acc-label">Place</span>
              <span className="reel-acc-value">
                {format === 'regions'
                  ? id === 'us'
                    ? 'United States'
                    : 'World'
                  : selected?.name ?? 'Pick a territory'}
                {format !== 'regions' && mainland && showMainland ? ' · mainland' : ''}
              </span>
            </summary>
            <div className="reel-acc-body">
              {format === 'regions' ? (
                <div className="reel-seg" role="group" aria-label="Map scope">
                  <button
                    type="button"
                    className={`reel-seg-btn${id !== 'us' ? ' is-active' : ''}`}
                    aria-pressed={id !== 'us'}
                    onClick={() => chooseRegionScope('world')}
                  >
                    World
                  </button>
                  <button
                    type="button"
                    className={`reel-seg-btn${id === 'us' ? ' is-active' : ''}`}
                    aria-pressed={id === 'us'}
                    onClick={() => chooseRegionScope('us')}
                  >
                    United States
                  </button>
                </div>
              ) : (
                <>
                  <form className="reel-search" onSubmit={openFirstMatch}>
                    <label htmlFor="reel-territory-search">Territory</label>
                    <input
                      id="reel-territory-search"
                      type="search"
                      value={query}
                      placeholder="Search France, Brazil…"
                      autoComplete="off"
                      autoCorrect="off"
                      spellCheck={false}
                      onChange={(e) => setQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') openFirstMatch(e)
                      }}
                    />
                  </form>
                  <div className="reel-list-wrap">
                    {!catalog ? (
                      <p className="muted">Loading catalog…</p>
                    ) : filtered.length === 0 ? (
                      <p className="muted">No matches for “{query.trim()}”.</p>
                    ) : (
                      <ul className="reel-list">
                        {filtered.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              className={`reel-pick${id === t.id ? ' is-active' : ''}`}
                              onClick={() => openTerritory(t)}
                            >
                              <span className="reel-pick-name">
                                {t.modernName ? `${t.name} → ${t.modernName}` : t.name}
                              </span>
                              <span className="reel-pick-meta">
                                {t.region ? `${t.region} · ${t.fromYear}–${t.toYear}` : `${t.fromYear}–${t.toYear}`}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {showMainland && (
                    <div className="reel-opt-field">
                      <span className="reel-opt-label">Land</span>
                      <div className="reel-seg" role="group" aria-label="Overseas land">
                        <button
                          type="button"
                          className={`reel-seg-btn${!mainland ? ' is-active' : ''}`}
                          aria-pressed={!mainland}
                          onClick={() => navigate({ page: 'reel', id, mainland: false })}
                        >
                          Full country
                        </button>
                        <button
                          type="button"
                          className={`reel-seg-btn${mainland ? ' is-active' : ''}`}
                          aria-pressed={mainland}
                          onClick={() => navigate({ page: 'reel', id, mainland: true })}
                        >
                          Mainland only
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </details>

          <details className="reel-acc" name="reel-options">
            <summary>
              <span className="reel-acc-label">Years</span>
              <span className="reel-acc-value">
                {startYear != null && endYear != null ? `${startYear}–${endYear}` : 'Waiting for years'}
              </span>
            </summary>
            <div className="reel-acc-body">
              <div className="reel-year-range">
                <label>
                  <span className="visually-hidden">Start year</span>
                  <select
                    value={startYear ?? ''}
                    disabled={!frameYears.length}
                    onChange={(e) => setFromYear(Number(e.target.value))}
                  >
                    {!frameYears.length && <option value="">—</option>}
                    {frameYears.map((y) => (
                      <option
                        key={`from-${y}`}
                        value={y}
                        disabled={endYear != null && frameYears.length > 1 && y >= endYear}
                      >
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="reel-year-sep" aria-hidden="true">→</span>
                <label>
                  <span className="visually-hidden">End year</span>
                  <select
                    value={endYear ?? ''}
                    disabled={!frameYears.length}
                    onChange={(e) => setToYear(Number(e.target.value))}
                  >
                    {!frameYears.length && <option value="">—</option>}
                    {frameYears.map((y) => (
                      <option
                        key={`to-${y}`}
                        value={y}
                        disabled={startYear != null && frameYears.length > 1 && y <= startYear}
                      >
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </details>

          {format === 'com' && (
            <details className="reel-acc" name="reel-options">
              <summary>
                <span className="reel-acc-label">Picture</span>
                <span className="reel-acc-value">
                  {METRICS[heatMetric].label}
                  {overlayKind ? ` · ${overlayKind}` : ''}
                </span>
              </summary>
              <div className="reel-acc-body">
                <div className="reel-opt-field reel-opt-heat">
                  <span className="reel-opt-label">Heat map</span>
                  <CatalogHeatPicker
                    available={heatAvailable}
                    value={heatMetric}
                    onChange={(m) => {
                      setHeatMetric(m)
                      if (!overlayKind) setVisibleComs((prev) => new Set(prev).add(m))
                    }}
                  />
                </div>
                <div className="reel-opt-field reel-opt-coms">
                  <span className="reel-opt-label">Centers</span>
                  <CatalogMetricControls
                    available={available}
                    visible={visibleComs}
                    onToggle={toggleCom}
                    missing={missing}
                    disableMissing
                  />
                </div>
                <div className="reel-opt-field">
                  <span className="reel-opt-label">Overlay</span>
                  <div className="reel-seg" role="group" aria-label="Elevation and climate overlay">
                    <button
                      type="button"
                      className={`reel-seg-btn${overlayKind == null ? ' is-active' : ''}`}
                      aria-pressed={overlayKind == null}
                      onClick={() => chooseOverlay(null)}
                    >
                      Off
                    </button>
                    <button
                      type="button"
                      className={`reel-seg-btn${overlayKind === 'elevation' ? ' is-active' : ''}`}
                      aria-pressed={overlayKind === 'elevation'}
                      onClick={() => chooseOverlay('elevation')}
                    >
                      Elevation
                    </button>
                    <button
                      type="button"
                      className={`reel-seg-btn${overlayKind === 'temp' ? ' is-active' : ''}`}
                      aria-pressed={overlayKind === 'temp'}
                      onClick={() => chooseOverlay('temp')}
                    >
                      Temperature
                    </button>
                    <button
                      type="button"
                      className={`reel-seg-btn${overlayKind === 'precip' ? ' is-active' : ''}`}
                      aria-pressed={overlayKind === 'precip'}
                      onClick={() => chooseOverlay('precip')}
                    >
                      Precipitation
                    </button>
                  </div>
                </div>
              </div>
            </details>
          )}

          {mainland && showMainland && format !== 'regions' && (
            <p className="reel-layers-note">Far overseas parts are left out of this reel.</p>
          )}
          {format === 'com' && heatMetric !== 'population' && (
            <p className="reel-layers-note">
              Forest / lights / cows heat is present-day (static under the year scrub).
            </p>
          )}
          {format === 'change' && changeTimeline?.mixedSources && (
            <p className="reel-layers-note">
              Span crosses HYDE (pre-1975) and GHS-POP (1975+); pick 1975+ for crisp same-source 1 km comparisons.
            </p>
          )}
          {isFieldChangeFormat(format) && climateTimeline?.note && (
            <p className="reel-layers-note">{climateTimeline.note}</p>
          )}
          {(format === 'landuse' || format === 'urban') && (
            <p className="reel-layers-note">
              {format === 'landuse' && landuseTimeline?.note
                ? landuseTimeline.note
                : format === 'urban' && urbanTimeline?.note
                  ? urbanTimeline.note
                  : 'HYDE land-use and urban layers.'}
            </p>
          )}
          {format === 'regions' && regionTimeline?.note && (
            <p className="reel-layers-note">{regionTimeline.note}</p>
          )}
          {format === 'com' && overlayKind && overlay?.note && (
            <p className="reel-layers-note">
              {overlay.note} The wash stays still while population moves. Turn People on to show the geocenter.
            </p>
          )}
          {overlayError && format === 'com' && overlayKind && <p className="error">{overlayError}</p>}

          {lastExport && (
            <p className="reel-export-hint">
              {savedPath ? (
                <>
                  Saved <code>{lastExport}</code> — ready to review and post below.
                </>
              ) : (
                <>
                  Downloaded <code>{lastExport}</code> — could not save to <code>reel/recordings/raw/</code>.
                </>
              )}
            </p>
          )}
        </aside>

        <div className="reel-main">
          {error && format !== 'regions' && <p className="error">{error}</p>}
          {regionError && format === 'regions' && <p className="error">{regionError}</p>}
          {!id && !error && format !== 'regions' && <p className="muted">Pick a territory to preview the reel.</p>}
          {format !== 'regions' && id && timeline?.id === id && startYear != null && endYear != null && !activeTimeline && !error && format !== 'landuse' && format !== 'urban' && !isFieldChangeFormat(format) && (
            <p className="muted">Pick a wider year range (need at least two frames).</p>
          )}
          {format !== 'regions' && id && (!timeline || timeline.id !== id) && !error && !isRegionScope(id) && (
            <p className="muted">Loading {id}…</p>
          )}
          {format === 'regions' && regionLoading && !regionError && <p className="muted">Loading region map…</p>}
          {format === 'regions' && !regionLoading && regionTimeline && startYear != null && endYear != null && !activeRegion && !regionError && (
            <p className="muted">Pick a wider year range (need at least two frames).</p>
          )}
          {format === 'regions' && !regionLoading && activeRegion && !regionError && (
            <RegionReelPlayer
              key={`${activeRegion.scope}-${activeRegion.metric}-${activeRegion.fromYear}-${activeRegion.toYear}`}
              timeline={activeRegion}
              autoRecord={autoRecord}
              includeEndCard={includeEndCard}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const saved = await saveRecording(blob, filename)
                  if (saved) {
                    setSavedPath(saved.path)
                    setPostResult(null)
                    setPostError(null)
                    void refreshRecordings(saved.filename)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
            />
          )}
          {activeTimeline && format === 'com' && (
            <ReelPlayer
              key={`${activeTimeline.id}-${activeTimeline.fromYear}-${activeTimeline.toYear}-${heatMountKey}`}
              timeline={activeTimeline}
              layers={{
                heatMetric,
                heatDensity: heatMetric === 'population' ? null : heatDensity,
                visibleComs: [...visibleComs],
                overlays,
                overlayKind,
                overlay: overlayKind ? overlay : null,
              }}
              autoRecord={autoRecord}
              includeEndCard={includeEndCard}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const saved = await saveRecording(blob, filename)
                  if (saved) {
                    setSavedPath(saved.path)
                    setPostResult(null)
                    setPostError(null)
                    void refreshRecordings(saved.filename)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
            />
          )}
          {(format === 'change' || isFieldChangeFormat(format)) && changeError && (
            <p className="error">{changeError}</p>
          )}
          {(format === 'change' || isFieldChangeFormat(format)) && changeLoading && !changeError && (
            <p className="muted">
              Computing{' '}
              {format === 'change'
                ? 'population'
                : format === 'tempchange'
                  ? 'temperature'
                  : format === 'precipchange'
                    ? 'precipitation'
                    : 'carbon'}{' '}
              change grids…
            </p>
          )}
          {id && (format === 'landuse' || format === 'urban') && layerError && <p className="error">{layerError}</p>}
          {id && (format === 'landuse' || format === 'urban') && layerLoading && !layerError && (
            <p className="muted">Computing {format === 'landuse' ? 'land use' : 'urban/rural'} maps…</p>
          )}
          {format === 'landuse' && !layerLoading && activeLanduse && !layerError && (
            <LayerReelPlayer
              key={`landuse-${activeLanduse.id}-${activeLanduse.fromYear}-${activeLanduse.toYear}-${mainland ? 'mainland' : 'full'}`}
              timeline={activeLanduse}
              autoRecord={autoRecord}
              includeEndCard={includeEndCard}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const saved = await saveRecording(blob, filename)
                  if (saved) {
                    setSavedPath(saved.path)
                    setPostResult(null)
                    setPostError(null)
                    void refreshRecordings(saved.filename)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
            />
          )}
          {format === 'urban' && !layerLoading && activeUrban && !layerError && (
            <LayerReelPlayer
              key={`urban-${activeUrban.id}-${activeUrban.fromYear}-${activeUrban.toYear}-${mainland ? 'mainland' : 'full'}`}
              timeline={activeUrban}
              autoRecord={autoRecord}
              includeEndCard={includeEndCard}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const saved = await saveRecording(blob, filename)
                  if (saved) {
                    setSavedPath(saved.path)
                    setPostResult(null)
                    setPostError(null)
                    void refreshRecordings(saved.filename)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
            />
          )}
          {isFieldChangeFormat(format) && !changeLoading && climateTimeline && climateTimeline.id === id && !changeError && (
            <ChangeReelPlayer
              key={`${climateTimeline.kind}-${climateTimeline.id}-${climateTimeline.fromYear}-${climateTimeline.toYear}-${climateTimeline.mode}-${mainland ? 'mainland' : 'full'}`}
              timeline={climateTimeline}
              autoRecord={autoRecord}
              includeEndCard={includeEndCard}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const saved = await saveRecording(blob, filename)
                  if (saved) {
                    setSavedPath(saved.path)
                    setPostResult(null)
                    setPostError(null)
                    void refreshRecordings(saved.filename)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
            />
          )}
          {activeTimeline && format === 'change' && !changeLoading && changeTimeline && !changeError && (
            <ChangeReelPlayer
              key={`change-${changeTimeline.id}-${changeTimeline.fromYear}-${changeTimeline.toYear}-${changeTimeline.mode}-${mainland ? 'mainland' : 'full'}`}
              timeline={changeTimeline}
              autoRecord={autoRecord}
              includeEndCard={includeEndCard}
              onExported={async (blob, filename) => {
                setLastExport(filename)
                try {
                  const saved = await saveRecording(blob, filename)
                  if (saved) {
                    setSavedPath(saved.path)
                    setPostResult(null)
                    setPostError(null)
                    void refreshRecordings(saved.filename)
                    return true
                  }
                } catch {
                  /* browser download fallback */
                }
                return false
              }}
            />
          )}

          <section className="reel-post" aria-label="Post to YouTube Shorts">
            <div className="reel-post-head">
              <h2 className="reel-post-title">Post to YouTube Shorts</h2>
              <div className="reel-auth-actions">
                {ytAuth && (
                  <span
                    className={`reel-auth-badge${
                      ytAuth.source === 'arena'
                        ? ' is-warn'
                        : !ytAuth.hasToken
                          ? ' is-missing'
                          : ' is-ok'
                    }`}
                  >
                    {ytAuth.source === 'arena' && ytAuth.hasToken
                      ? 'Using Arena YouTube channel'
                      : ytAuth.source === 'local' && ytAuth.hasToken
                        ? 'Connected (Countries-CoM)'
                        : ytAuth.source === 'custom' && ytAuth.hasToken
                          ? 'Connected (custom COM_YT_DIR)'
                          : 'Not signed in'}
                  </span>
                )}
                {authWaiting ? (
                  <button type="button" className="btn reel-btn-auth" onClick={() => void cancelReauth()}>
                    Cancel sign-in
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn reel-btn-auth"
                    disabled={posting}
                    onClick={() => void startReauth()}
                  >
                    <LogIn aria-hidden="true" />
                    Reauthenticate
                  </button>
                )}
              </div>
            </div>

            {authWaiting && (
              <p className="reel-post-note" role="status">
                Finish Google sign-in in the browser window. Use the YouTube channel account.
              </p>
            )}
            {authError && <p className="error reel-post-msg">{authError}</p>}
            {authMsg && !authError && !authWaiting && <p className="reel-pipeline-msg">{authMsg}</p>}

            {ytAuth?.source === 'arena' && (
              <p className="reel-post-note">
                {ytAuth.hasToken
                  ? 'Uploads go to your Arena YouTube channel. Reauthenticate to sign in again.'
                  : 'Arena credentials are set up, and YouTube is not signed in. Reauthenticate to connect the channel.'}{' '}
                Add <code>reel/pipeline/.env</code> to switch to a Countries-CoM channel.
              </p>
            )}

            {recordings.length === 0 && composed.length === 0 && posted.length === 0 ? (
              <p className="muted">
                No recordings queued yet. Click <strong>Record Short</strong> above — it saves here
                automatically with a default title and caption.
              </p>
            ) : recordings.length === 0 ? (
              <p className="muted">
                No raw recordings queued. Converted and posted clips are listed below.
              </p>
            ) : (
              <form
                className="reel-post-form"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!selectedFile || !postTitle.trim() || posting) return
                  setPosting(true)
                  setPostError(null)
                  setPostResult(null)
                  try {
                    const res = await fetch('/api/reel/post', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        filename: selectedFile,
                        title: postTitle.trim(),
                        description: postDesc,
                        privacy: postPrivacy,
                      }),
                    })
                    const data = (await res.json()) as PostResult & { detail?: string }
                    if (!res.ok) {
                      setPostError(data.detail || 'Upload failed.')
                    } else {
                      setPostResult(data)
                      void refreshRecordings()
                    }
                  } catch (err: unknown) {
                    setPostError(err instanceof Error ? err.message : 'Upload failed.')
                  } finally {
                    setPosting(false)
                  }
                }}
              >
                <div className="reel-post-row">
                  <label className="reel-post-field reel-post-file">
                    <span>Recording</span>
                    <select
                      value={selectedFile}
                      disabled={posting}
                      onChange={(e) => {
                        const name = e.target.value
                        selectedFileRef.current = name
                        setSelectedFile(name)
                        applyDraft(recordings.find((r) => r.filename === name))
                        setPostError(null)
                        setPostResult(null)
                        setValidateReport(null)
                        setPipelineMsg(null)
                        setPipelineError(null)
                      }}
                    >
                      {recordings.map((r) => (
                        <option key={r.filename} value={r.filename}>
                          {r.filename} ({formatBytes(r.bytes)})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="reel-post-field reel-post-privacy">
                    <span>Privacy</span>
                    <select
                      value={postPrivacy}
                      disabled={posting}
                      onChange={(e) =>
                        setPostPrivacy(e.target.value as 'public' | 'unlisted' | 'private')
                      }
                    >
                      <option value="public">Public</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="private">Private</option>
                    </select>
                  </label>
                </div>

                <div className="reel-pipeline" aria-label="Recording pipeline">
                  <button
                    type="button"
                    className="btn reel-btn-watch"
                    disabled={!selectedFile || posting || Boolean(pipelineBusy)}
                    onClick={() => {
                      const rec = recordings.find((r) => r.filename === selectedFile)
                      if (rec) watchClip('raw', rec.filename, rec.mtime)
                    }}
                  >
                    <Eye aria-hidden="true" />
                    Watch demo
                  </button>
                  <button
                    type="button"
                    className="btn reel-btn-validate"
                    disabled={!selectedFile || posting || Boolean(pipelineBusy)}
                    onClick={() => void validateSelected()}
                  >
                    <CheckCircle2 aria-hidden="true" />
                    {pipelineBusy === 'validate' ? 'Validating…' : 'Validate'}
                  </button>
                  <button
                    type="button"
                    className="btn reel-btn-convert"
                    disabled={!selectedFile || posting || Boolean(pipelineBusy)}
                    onClick={() => void convertSelected()}
                  >
                    <Film aria-hidden="true" />
                    {pipelineBusy === 'convert' ? 'Converting…' : 'Convert to MP4'}
                  </button>
                  {selectedFile && (
                    <a
                      className="btn reel-btn-download"
                      href={recordingUrl(
                        'raw',
                        selectedFile,
                        recordings.find((r) => r.filename === selectedFile)?.mtime,
                        true,
                      )}
                      download={selectedFile}
                    >
                      <Download aria-hidden="true" />
                      Download
                    </a>
                  )}
                  <button
                    type="button"
                    className="btn reel-btn-delete reel-btn-icon"
                    disabled={!selectedFile || posting || Boolean(pipelineBusy)}
                    aria-label={
                      pipelineBusy?.startsWith(`delete:raw:${selectedFile}`)
                        ? `Deleting ${selectedFile}`
                        : `Delete ${selectedFile}`
                    }
                    title="Delete"
                    onClick={() => void deleteClip('raw', selectedFile)}
                  >
                    <X aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn reel-btn-refresh"
                    disabled={posting || Boolean(pipelineBusy)}
                    onClick={() => {
                      setPipelineMsg(null)
                      setPipelineError(null)
                      void refreshRecordings(selectedFile)
                    }}
                  >
                    <RefreshCw aria-hidden="true" />
                    Refresh
                  </button>
                </div>

                {watching && (
                  <div className="reel-watch">
                    <div className="reel-watch-head">
                      <span>
                        Watching {watching.folder}/{watching.filename}
                      </span>
                      <button
                        type="button"
                        className="btn reel-btn-close reel-btn-icon"
                        aria-label="Close preview"
                        title="Close"
                        onClick={() => setWatching(null)}
                      >
                        <X aria-hidden="true" />
                      </button>
                    </div>
                    <video
                      key={`${watching.folder}-${watching.filename}-${watching.mtime}`}
                      className="reel-watch-video"
                      src={recordingUrl(watching.folder, watching.filename, watching.mtime)}
                      controls
                      playsInline
                      autoPlay
                    />
                  </div>
                )}

                {validateReport && (
                  <p className={`reel-validate${validateReport.ok ? ' is-ok' : ' is-bad'}`}>
                    {validateReport.ok ? 'Valid Short' : 'Not a valid Short'}
                    {validateReport.width && validateReport.height
                      ? ` · ${validateReport.width}×${validateReport.height}`
                      : ''}
                    {validateReport.durationSec != null ? ` · ${validateReport.durationSec}s` : ''}
                    {(validateReport.errors ?? []).length > 0
                      ? ` — ${(validateReport.errors ?? []).join(' ')}`
                      : ''}
                    {(validateReport.warnings ?? []).length > 0
                      ? ` Warnings: ${(validateReport.warnings ?? []).join(' ')}`
                      : ''}
                  </p>
                )}

                <label className="reel-post-field">
                  <span className="reel-post-label-row">
                    <span>Title</span>
                    <span className="reel-post-count">{postTitle.length}/100</span>
                  </span>
                  <input
                    type="text"
                    maxLength={100}
                    required
                    disabled={posting}
                    value={postTitle}
                    onChange={(e) => setPostTitle(e.target.value)}
                  />
                </label>

                <label className="reel-post-field">
                  <span>Description / caption</span>
                  <textarea
                    rows={5}
                    disabled={posting}
                    value={postDesc}
                    onChange={(e) => setPostDesc(e.target.value)}
                  />
                </label>

                <div className="reel-post-actions">
                  <button
                    type="submit"
                    className="btn reel-btn-post"
                    disabled={posting || !selectedFile || !postTitle.trim() || !ytAuth?.hasToken}
                  >
                    <Upload aria-hidden="true" />
                    {posting ? 'Converting & uploading…' : 'Post to YouTube'}
                  </button>
                  <button
                    type="button"
                    className="btn reel-btn-reset"
                    disabled={posting || !selectedFile || pipelineBusy === 'caption'}
                    onClick={() => void resetCaption()}
                  >
                    <RotateCcw aria-hidden="true" />
                    {pipelineBusy === 'caption' ? 'Generating…' : 'Reset caption'}
                  </button>
                </div>
              </form>
            )}

            {pipelineError && <p className="error reel-post-msg">{pipelineError}</p>}
            {pipelineMsg && !pipelineError && <p className="reel-pipeline-msg">{pipelineMsg}</p>}
            {postError && <p className="error reel-post-msg">{postError}</p>}
            {postResult?.shortsUrl && (
              <p className="reel-post-success">
                Uploaded ({postResult.privacy || postPrivacy})!{' '}
                <a href={postResult.shortsUrl} target="_blank" rel="noreferrer">
                  Open Short
                </a>
                {postResult.studioUrl && (
                  <>
                    {' · '}
                    <a href={postResult.studioUrl} target="_blank" rel="noreferrer">
                      YouTube Studio
                    </a>
                  </>
                )}
              </p>
            )}

            {(composed.length > 0 || posted.length > 0) && (
              <div className="reel-stages">
                {composed.length > 0 && (
                  <div className="reel-stage-list">
                    <h3>Converted MP4s</h3>
                    <ul>
                      {composed.map((f) => (
                        <li key={`composed-${f.filename}`}>
                          <span>
                            {f.filename} ({formatBytes(f.bytes)})
                          </span>
                          <span className="reel-stage-actions">
                            <button
                              type="button"
                              className="btn reel-btn-watch"
                              disabled={Boolean(pipelineBusy)}
                              onClick={() => watchClip('composed', f.filename, f.mtime)}
                            >
                              <Eye aria-hidden="true" />
                              Watch demo
                            </button>
                            <a
                              className="btn reel-btn-download"
                              href={recordingUrl('composed', f.filename, f.mtime, true)}
                              download={f.filename}
                            >
                              <Download aria-hidden="true" />
                              Download
                            </a>
                            <button
                              type="button"
                              className="btn reel-btn-delete reel-btn-icon"
                              disabled={Boolean(pipelineBusy)}
                              aria-label={`Delete ${f.filename}`}
                              title="Delete"
                              onClick={() => void deleteClip('composed', f.filename)}
                            >
                              <X aria-hidden="true" />
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {posted.length > 0 && (
                  <div className="reel-stage-list">
                    <h3>Posted</h3>
                    <ul>
                      {posted.map((f) => (
                        <li key={`posted-${f.filename}`}>
                          <span>
                            {f.filename} ({formatBytes(f.bytes)})
                          </span>
                          <span className="reel-stage-actions">
                            <button
                              type="button"
                              className="btn reel-btn-watch"
                              disabled={Boolean(pipelineBusy)}
                              onClick={() => watchClip('posted', f.filename, f.mtime)}
                            >
                              <Eye aria-hidden="true" />
                              Watch demo
                            </button>
                            <a
                              className="btn reel-btn-download"
                              href={recordingUrl('posted', f.filename, f.mtime, true)}
                              download={f.filename}
                            >
                              <Download aria-hidden="true" />
                              Download
                            </a>
                            <button
                              type="button"
                              className="btn reel-btn-delete reel-btn-icon"
                              disabled={Boolean(pipelineBusy)}
                              aria-label={`Delete ${f.filename}`}
                              title="Delete"
                              onClick={() => void deleteClip('posted', f.filename)}
                            >
                              <X aria-hidden="true" />
                            </button>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {recordings.length === 0 && watching && (
              <div className="reel-watch">
                <div className="reel-watch-head">
                  <span>
                    Watching {watching.folder}/{watching.filename}
                  </span>
                  <button
                    type="button"
                    className="btn reel-btn-close reel-btn-icon"
                    aria-label="Close preview"
                    title="Close"
                    onClick={() => setWatching(null)}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
                <video
                  key={`${watching.folder}-${watching.filename}-${watching.mtime}`}
                  className="reel-watch-video"
                  src={recordingUrl(watching.folder, watching.filename, watching.mtime)}
                  controls
                  playsInline
                  autoPlay
                />
              </div>
            )}
          </section>
        </div>
      </div>
    </section>
  )
}
