import { cowHead } from '@lucide/lab'
import { Icon, Landmark, Lightbulb, TreePine, User, type LucideProps } from 'lucide-react'
import type { ReactNode } from 'react'

/** Present-day play targets. Time travel is always population. */
export type MetricId = 'population' | 'forest' | 'lights' | 'cows' | 'capital'

export type MetricDef = {
  id: MetricId
  label: string
  /** Short instruction noun: "population", "forest biomass", … */
  noun: string
  massLabel: string
  /** Shown after catalog totals, e.g. "metric tons" */
  unit: string
  heatLow: string
  heatHigh: string
  /** Metric button / mode accent (People stays blue) */
  accent: string
  /** CoM pin color on the map (People stays the original red) */
  comColor: string
  /** CSS class on `.page` / `.board-wrap` when this is the active play theme */
  themeClass: string | null
  /** Heat map stops, sparse → dense */
  heatStops: readonly string[]
  icon: (props: LucideProps) => ReactNode
}

const iconDefaults: LucideProps = {
  size: '1.1em',
  strokeWidth: 1.75,
  'aria-hidden': true,
}

function PeopleIcon(props: LucideProps) {
  return <User {...iconDefaults} {...props} />
}

function ForestIcon(props: LucideProps) {
  return <TreePine {...iconDefaults} {...props} />
}

function LightsIcon(props: LucideProps) {
  return <Lightbulb {...iconDefaults} {...props} />
}

function CowsIcon(props: LucideProps) {
  return <Icon iconNode={cowHead} {...iconDefaults} {...props} />
}

function CapitalIcon(props: LucideProps) {
  return <Landmark {...iconDefaults} {...props} />
}

/** Blue people (default), green forest, black lights, yellow cows. */
export const METRICS: Record<MetricId, MetricDef> = {
  population: {
    id: 'population',
    label: 'People',
    noun: 'population',
    massLabel: 'Population',
    unit: 'people',
    heatLow: 'Fewer people',
    heatHigh: 'More',
    accent: '#1d5fd1',
    // Same red as the original `--com` pin; land and buttons stay blue.
    comColor: '#ff4d1a',
    themeClass: null,
    heatStops: ['#1d5fd1', '#1fa7c9', '#8fdc5a', '#ffd23f', '#fff6d5'],
    icon: PeopleIcon,
  },
  forest: {
    id: 'forest',
    label: 'Forest',
    noun: 'forest biomass',
    massLabel: 'Aboveground biomass',
    unit: 'metric tons',
    heatLow: 'Less biomass',
    heatHigh: 'More',
    accent: '#1b7f3a',
    comColor: '#1b7f3a',
    themeClass: 'is-forest',
    // Pale → deep green so greener reads as more forest
    heatStops: ['#f7fff0', '#e8f5c8', '#a3d977', '#3fa34a', '#1b7f3a'],
    icon: ForestIcon,
  },
  lights: {
    id: 'lights',
    label: 'Lights',
    noun: 'night lights',
    massLabel: 'Night lights',
    unit: 'nanoWatts/cm²/sr',
    heatLow: 'Darker',
    heatHigh: 'Brighter',
    accent: '#111111',
    comColor: '#111111',
    themeClass: 'is-lights',
    // Black → amber → yellow highs after a guess
    heatStops: ['#111111', '#3d2a00', '#b8860b', '#ffd400', '#fff6a8'],
    icon: LightsIcon,
  },
  cows: {
    id: 'cows',
    label: 'Cows',
    noun: 'cows',
    massLabel: 'Enteric methane',
    unit: 'metric tons CH₄',
    heatLow: 'Fewer cows',
    heatHigh: 'More',
    accent: '#e6b800',
    comColor: '#e6b800',
    themeClass: 'is-cows',
    // Yellow → white; start a touch darker than the original #e6b800
    heatStops: ['#c9a000', '#e0c43a', '#f0d86a', '#fff1b8', '#fffceb'],
    icon: CowsIcon,
  },
  capital: {
    id: 'capital',
    label: 'Capital',
    noun: 'capital',
    massLabel: 'Capital',
    unit: 'people',
    heatLow: 'Fewer people',
    heatHigh: 'More',
    accent: '#0f6b4c',
    comColor: '#0f6b4c',
    themeClass: 'is-capital',
    heatStops: ['#1d5fd1', '#1fa7c9', '#8fdc5a', '#ffd23f', '#fff6d5'],
    icon: CapitalIcon,
  },
}

/** Catalog fact totals: `12,345,678 metric tons`, etc. */
export function formatMass(value: number, unit: string): string {
  return `${Math.round(value).toLocaleString('en-US')} ${unit}`
}

export const METRIC_ORDER: MetricId[] = ['population', 'forest', 'lights', 'cows']

/** Random / Play targets, including the capital city. */
export const PLAY_ORDER: MetricId[] = [...METRIC_ORDER, 'capital']

export function metricDef(id: string | null | undefined): MetricDef {
  if (id && id in METRICS) return METRICS[id as MetricId]
  return METRICS.population
}

export function parseMetric(value: string | null | undefined): MetricId {
  if (value && value in METRICS) return value as MetricId
  return 'population'
}

/** Catalog / popup copy when a territory has no mass for this metric. */
export function noDataMessage(metric: MetricId): string {
  if (metric === 'capital') {
    return 'No capital for this territory — continents are not in the Capitals game.'
  }
  const { noun } = METRICS[metric]
  return `No ${noun} in this territory in our dataset — it isn’t included in Random for this metric.`
}
