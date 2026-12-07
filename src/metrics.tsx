import type { ReactNode, SVGProps } from 'react'

/** Present-day CoM targets. Time travel is always population. */
export type MetricId = 'population' | 'forest' | 'lights' | 'cows'

export type MetricDef = {
  id: MetricId
  label: string
  /** Short instruction noun: "population", "forest biomass", … */
  noun: string
  massLabel: string
  heatLow: string
  heatHigh: string
  /** Dot / toggle color (catalog overlays keep land blue) */
  comColor: string
  /** CSS class on `.page` / `.board-wrap` when this is the active play theme */
  themeClass: string | null
  /** Heat map stops, sparse → dense */
  heatStops: readonly string[]
  icon: (props: SVGProps<SVGSVGElement>) => ReactNode
}

function iconProps(props: SVGProps<SVGSVGElement>) {
  return {
    viewBox: '0 0 24 24',
    width: '1.1em',
    height: '1.1em',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    ...props,
  }
}

function PeopleIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...iconProps(props)}>
      <circle cx="9" cy="7" r="3" />
      <path d="M3 20v-1a5 5 0 0 1 10 0v1" />
      <circle cx="17" cy="8" r="2.5" />
      <path d="M22 20v-1a4 4 0 0 0-5-3.85" />
    </svg>
  )
}

function ForestIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...iconProps(props)}>
      <path d="M12 21v-6" />
      <path d="M12 15 7 9h10l-5 6Z" />
      <path d="M12 11 8.5 6h7L12 11Z" />
      <path d="M12 8 10 5h4L12 8Z" />
    </svg>
  )
}

function LightsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...iconProps(props)}>
      <path d="M9 18h6" />
      <path d="M10 21h4" />
      <path d="M12 3a6 6 0 0 0-3.5 10.8V16h7v-2.2A6 6 0 0 0 12 3Z" />
    </svg>
  )
}

function CowsIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...iconProps(props)}>
      <ellipse cx="12" cy="13.5" rx="7" ry="4.5" />
      <circle cx="8.5" cy="8" r="2.2" />
      <circle cx="15.5" cy="8" r="2.2" />
      <path d="M10.5 8.2h3" />
      <path d="M7 17.5v2.5M17 17.5v2.5" />
      <path d="M9.5 12.5h.1M14.5 12.5h.1" />
    </svg>
  )
}

/** Blue people (default), green forest, black lights, yellow cows. */
export const METRICS: Record<MetricId, MetricDef> = {
  population: {
    id: 'population',
    label: 'People',
    noun: 'population',
    massLabel: 'Population',
    heatLow: 'Fewer people',
    heatHigh: 'More',
    comColor: '#1d5fd1',
    themeClass: null,
    heatStops: ['#1d5fd1', '#1fa7c9', '#8fdc5a', '#ffd23f', '#fff6d5'],
    icon: PeopleIcon,
  },
  forest: {
    id: 'forest',
    label: 'Forest',
    noun: 'forest biomass',
    massLabel: 'Aboveground biomass',
    heatLow: 'Less biomass',
    heatHigh: 'More',
    comColor: '#1b7f3a',
    themeClass: 'is-forest',
    heatStops: ['#1b7f3a', '#3fa34a', '#a3d977', '#e8f5c8', '#f7fff0'],
    icon: ForestIcon,
  },
  lights: {
    id: 'lights',
    label: 'Lights',
    noun: 'night lights',
    massLabel: 'Night lights',
    heatLow: 'Darker',
    heatHigh: 'Brighter',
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
    massLabel: 'Cows (methane)',
    heatLow: 'Fewer cows',
    heatHigh: 'More',
    comColor: '#e6b800',
    themeClass: 'is-cows',
    heatStops: ['#e6b800', '#f0c93a', '#f6de7a', '#fff1b8', '#fffceb'],
    icon: CowsIcon,
  },
}

export const METRIC_ORDER: MetricId[] = ['population', 'forest', 'lights', 'cows']

export function metricDef(id: string | null | undefined): MetricDef {
  if (id && id in METRICS) return METRICS[id as MetricId]
  return METRICS.population
}

export function parseMetric(value: string | null | undefined): MetricId {
  if (value && value in METRICS) return value as MetricId
  return 'population'
}
