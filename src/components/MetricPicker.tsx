import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import type { MetricId } from '../api'
import { METRIC_ORDER, METRICS, PLAY_ORDER, type MetricDef } from '../metrics'

type Props = {
  /** Metrics that currently have server data (plus population). */
  available: MetricId[]
  value: MetricId
  onChange: (metric: MetricId) => void
  /**
   * Closed-button label. Catalog’s Time Travel uses “Time Travel?”;
   * Random defaults to “Change target?”.
   */
  label?: string
}

/**
 * Quiet outlined button + popover, same pattern as `TimeTravelPicker`.
 * Picks the Random/Play target (people, forest, lights, cows, or capital).
 */
export function MetricPicker({ available, value, onChange, label = 'Change target?' }: Props) {
  const options = PLAY_ORDER.filter((id) => available.includes(id)).map((id) => METRICS[id])
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const current = METRICS[value]
  const CurrentIcon = current.icon

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    const panel = panelRef.current
    if (!open || !panel) return
    const target =
      panel.querySelector<HTMLElement>('[aria-current="true"]') ?? panel.querySelector<HTMLElement>('button')
    target?.focus()
  }, [open])

  // Mirror Time Travel: question when on the default; current name once you’ve switched.
  const buttonLabel = value === 'population' ? label : current.label

  return (
    <div className="tt-picker metric-menu" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`tt-button${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <CurrentIcon className="tt-icon" />
        {buttonLabel}
      </button>
      {open && (
        <div className="tt-panel" id={panelId} ref={panelRef} role="dialog" aria-label="Change target">
          <p className="tt-panel-title">Guess the center of…</p>
          {options.length === 0 ? (
            <p className="tt-panel-note">No other targets are available right now.</p>
          ) : (
            <ul className="metric-menu-list">
              {options.map((m) => {
                const Icon = m.icon
                const active = m.id === value
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      className={`metric-menu-option${active ? ' is-current' : ''}${m.id === 'cows' ? ' is-light' : ''}`}
                      aria-current={active ? 'true' : undefined}
                      style={{ '--metric-color': m.accent } as CSSProperties}
                      onClick={() => {
                        onChange(m.id)
                        setOpen(false)
                        buttonRef.current?.focus()
                      }}
                    >
                      <Icon />
                      <span>{m.label}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
          <p className="tt-panel-note">
            People is the default. Forest, lights, cows, and capital use different targets on the same borders.
          </p>
        </div>
      )}
    </div>
  )
}

type ToggleProps = {
  available: MetricId[]
  /** Which CoM dots are visible on the map */
  visible: Set<MetricId>
  onToggle: (metric: MetricId) => void
  /** Metrics with no mass here — still toggleable, shown muted */
  missing?: Set<MetricId>
  /** When set, missing metrics cannot be turned on (grayed out). */
  disableMissing?: boolean
  /** Called when the user clicks a disabled/missing metric (uses aria-disabled so clicks still fire). */
  onMissingClick?: (metric: MetricId) => void
  capitalAvailable?: boolean
  capitalVisible?: boolean
  onToggleCapital?: () => void
}

/** Catalog CoM toggles — land color stays fixed; overlays switch independently. */
export function CatalogMetricControls({
  available,
  visible,
  onToggle,
  missing,
  disableMissing = false,
  onMissingClick,
  capitalAvailable = false,
  capitalVisible = false,
  onToggleCapital,
}: ToggleProps) {
  const options = METRIC_ORDER.filter((id) => available.includes(id)).map((id) => METRICS[id])

  return (
    <div className="metric-controls" role="group" aria-label="Show centers of mass">
      <div className="metric-picker-options">
        {options.map((m) => {
          const noData = missing?.has(m.id)
          const locked = Boolean(disableMissing && noData)
          const softDisabled = Boolean(locked && onMissingClick)
          return (
            <MetricChip
              key={m.id}
              metric={m}
              pressed={locked ? false : visible.has(m.id)}
              nodata={noData}
              disabled={locked && !softDisabled}
              ariaDisabled={softDisabled}
              onClick={() => {
                if (locked) onMissingClick?.(m.id)
                else onToggle(m.id)
              }}
              title={
                locked
                  ? `${m.label}: no data for this territory`
                  : noData
                    ? `${m.label}: no data for this territory (show marker)`
                    : `Toggle ${m.label} center of mass`
              }
            />
          )
        })}
        {capitalAvailable && onToggleCapital && (
          <MetricChip
            metric={METRICS.capital}
            pressed={capitalVisible}
            onClick={onToggleCapital}
            title="Toggle capital city"
          />
        )}
      </div>
    </div>
  )
}

type HeatPickerProps = {
  available: MetricId[]
  value: MetricId
  onChange: (metric: MetricId) => void
}

/** Compact dropdown for the catalog map board (top-left). */
export function CatalogHeatPicker({ available, value, onChange }: HeatPickerProps) {
  const options = METRIC_ORDER.filter((id) => available.includes(id)).map((id) => METRICS[id])
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const current = METRICS[value]
  const CurrentIcon = current.icon

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  useEffect(() => {
    const panel = panelRef.current
    if (!open || !panel) return
    const target =
      panel.querySelector<HTMLElement>('[aria-current="true"]') ?? panel.querySelector<HTMLElement>('button')
    target?.focus()
  }, [open])

  return (
    <div className="tt-picker map-heat-picker" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`tt-button map-heat-button${open ? ' is-open' : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Heat map: ${current.label}`}
        title="Choose heat map"
        onClick={() => setOpen((o) => !o)}
      >
        <CurrentIcon className="tt-icon" />
        {current.label}
      </button>
      {open && (
        <div
          className="tt-panel map-heat-panel"
          id={panelId}
          ref={panelRef}
          role="listbox"
          aria-label="Heat map"
        >
          <p className="tt-panel-title">Heat map</p>
          <ul className="metric-menu-list">
            {options.map((m) => {
              const Icon = m.icon
              const active = m.id === value
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`metric-menu-option${active ? ' is-current' : ''}${m.id === 'cows' ? ' is-light' : ''}`}
                    aria-current={active ? 'true' : undefined}
                    style={{ '--metric-color': m.accent } as CSSProperties}
                    onClick={() => {
                      onChange(m.id)
                      setOpen(false)
                      buttonRef.current?.focus()
                    }}
                  >
                    <Icon />
                    <span>{m.label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

function MetricChip({
  metric,
  pressed,
  onClick,
  title,
  nodata = false,
  disabled = false,
  ariaDisabled = false,
}: {
  metric: MetricDef
  pressed: boolean
  onClick: () => void
  title?: string
  nodata?: boolean
  disabled?: boolean
  ariaDisabled?: boolean
}) {
  const Icon = metric.icon
  return (
    <button
      type="button"
      className={`metric-btn${pressed ? ' is-pressed' : ''}${metric.id === 'cows' ? ' is-light' : ''}${nodata ? ' is-nodata' : ''}`}
      aria-pressed={pressed}
      disabled={disabled}
      aria-disabled={ariaDisabled || undefined}
      title={title ?? metric.label}
      onClick={onClick}
      style={{ '--metric-color': nodata ? '#9a9a9a' : metric.accent } as CSSProperties}
    >
      <Icon />
      <span>{metric.label}</span>
    </button>
  )
}
