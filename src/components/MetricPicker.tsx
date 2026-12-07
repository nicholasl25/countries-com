import type { CSSProperties } from 'react'
import type { MetricId } from '../api'
import { METRIC_ORDER, METRICS, type MetricDef } from '../metrics'

type Props = {
  /** Metrics that currently have server data (plus population). */
  available: MetricId[]
  value: MetricId
  onChange: (metric: MetricId) => void
  /** Disable non-population options (e.g. while time traveling). */
  lockedToPopulation?: boolean
  label?: string
}

export function MetricPicker({
  available,
  value,
  onChange,
  lockedToPopulation = false,
  label = 'Guess the center of',
}: Props) {
  const options = METRIC_ORDER.filter((id) => available.includes(id)).map((id) => METRICS[id])

  return (
    <div className="metric-picker" role="group" aria-label={label}>
      <span className="metric-picker-label">{label}</span>
      <div className="metric-picker-options">
        {options.map((m) => (
          <MetricButton
            key={m.id}
            metric={m}
            pressed={value === m.id}
            disabled={lockedToPopulation && m.id !== 'population'}
            onClick={() => onChange(m.id)}
          />
        ))}
      </div>
    </div>
  )
}

type ToggleProps = {
  available: MetricId[]
  /** Which CoM dots are visible on the map */
  visible: Set<MetricId>
  onToggle: (metric: MetricId) => void
  /** Which metric drives the heat map */
  heatMetric: MetricId
  onHeatChange: (metric: MetricId) => void
}

/** Catalog controls: toggle CoM dots + pick the heat map, without theming the page. */
export function CatalogMetricControls({
  available,
  visible,
  onToggle,
  heatMetric,
  onHeatChange,
}: ToggleProps) {
  const options = METRIC_ORDER.filter((id) => available.includes(id)).map((id) => METRICS[id])

  return (
    <div className="metric-controls">
      <div className="metric-controls-row" role="group" aria-label="Show centers of mass">
        <span className="metric-picker-label">Show CoM</span>
        <div className="metric-picker-options">
          {options.map((m) => (
            <MetricButton
              key={m.id}
              metric={m}
              pressed={visible.has(m.id)}
              onClick={() => onToggle(m.id)}
              title={`Toggle ${m.label} center of mass`}
            />
          ))}
        </div>
      </div>
      <div className="metric-controls-row" role="group" aria-label="Heat map">
        <span className="metric-picker-label">Heat map</span>
        <div className="metric-picker-options">
          {options.map((m) => (
            <MetricButton
              key={m.id}
              metric={m}
              pressed={heatMetric === m.id}
              onClick={() => onHeatChange(m.id)}
              title={`${m.label} heat map`}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function MetricButton({
  metric,
  pressed,
  disabled,
  onClick,
  title,
}: {
  metric: MetricDef
  pressed: boolean
  disabled?: boolean
  onClick: () => void
  title?: string
}) {
  const Icon = metric.icon
  return (
    <button
      type="button"
      className={`metric-btn${pressed ? ' is-pressed' : ''}${metric.id === 'cows' ? ' is-light' : ''}`}
      aria-pressed={pressed}
      disabled={disabled}
      title={title ?? metric.label}
      onClick={onClick}
      style={{ '--metric-color': metric.comColor } as CSSProperties}
    >
      <Icon />
      <span>{metric.label}</span>
    </button>
  )
}
