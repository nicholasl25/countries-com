import { useRef, useState, type KeyboardEvent } from 'react'
import { routeHref } from '../router'

const TABS = [
  {
    id: 'game',
    label: 'The game',
    items: [
      'Countries.CoM is a map game.',
      'You get a country or region and click where you think the population center of mass is.',
      'That’s the balance point of where people live — not the geographic middle of the land.',
    ],
  },
  {
    id: 'scoring',
    label: 'Scoring',
    items: [
      'Closer guesses score higher.',
      'Places where people pile into a small area are less forgiving.',
      'Spread-out populations give you more room to miss.',
    ],
  },
  {
    id: 'play',
    label: 'Ways to play',
    items: [
      { href: routeHref({ page: 'daily' }), label: 'Daily', note: 'five new rounds each day' },
      {
        href: routeHref({ page: 'random', category: null, year: null, metric: 'population' }),
        label: 'Random',
        note: 'any territory, any time',
      },
      {
        href: routeHref({ page: 'catalog', category: null, year: null }),
        label: 'Catalog',
        note: 'answers and heat maps',
      },
    ],
  },
] as const

type TabId = (typeof TABS)[number]['id']

export function About() {
  const [tab, setTab] = useState<TabId>('game')
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const active = TABS.find((t) => t.id === tab) ?? TABS[0]
  const activeIndex = TABS.findIndex((t) => t.id === tab)

  function selectTab(index: number) {
    const next = TABS[(index + TABS.length) % TABS.length]
    setTab(next.id)
    tabRefs.current[(index + TABS.length) % TABS.length]?.focus()
  }

  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      event.preventDefault()
      selectTab(activeIndex + 1)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      event.preventDefault()
      selectTab(activeIndex - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      selectTab(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      selectTab(TABS.length - 1)
    }
  }

  return (
    <div className="about rise">
      <h1 className="about-title">About</h1>

      <div
        className="about-tabs"
        role="tablist"
        aria-label="About"
        onKeyDown={onTabKeyDown}
      >
        {TABS.map((t, i) => {
          const selected = t.id === tab
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`about-tab-${t.id}`}
              ref={(el) => {
                tabRefs.current[i] = el
              }}
              className={`about-tab${selected ? ' is-active' : ''}`}
              aria-selected={selected}
              aria-controls={`about-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      <div
        className="about-panel"
        role="tabpanel"
        id={`about-panel-${active.id}`}
        aria-labelledby={`about-tab-${active.id}`}
        tabIndex={0}
      >
        <ul className="about-bullets">
          {active.items.map((item) =>
            typeof item === 'string' ? (
              <li key={item}>{item}</li>
            ) : (
              <li key={item.label}>
                <a href={item.href}>{item.label}</a>
                <span> — {item.note}</span>
              </li>
            ),
          )}
        </ul>
      </div>

      <p className="about-links">
        <a className="btn btn-primary" href={routeHref({ page: 'daily' })}>
          Play today&apos;s Daily
        </a>
        <a className="about-sources-link" href={routeHref({ page: 'sources' })}>
          Data sources
        </a>
      </p>
    </div>
  )
}
