import { routeHref } from '../router'

const SCORE_BANDS = [
  { emoji: '🎯', range: '95+' },
  { emoji: '🟢', range: '80+' },
  { emoji: '🟡', range: '50+' },
  { emoji: '🟠', range: '20+' },
  { emoji: '🔴', range: 'under 20' },
] as const

export function About() {
  return (
    <div className="about rise">
      <h1 className="about-title">About</h1>

      <p className="about-lead">
        Click where a territory’s population balances out, not the geographic middle of its land.
        After you guess, a heat map reveals where people actually live. You can also aim with the
        arrow keys and press Enter.
      </p>

      <section className="about-section" aria-labelledby="about-scoring">
        <h2 id="about-scoring">Scoring</h2>
        <p>
          Each round scores from 0 to 100 based on distance relative to{' '}
          <span className="no-caps">σ</span>, a measure of how spread out the population is. Places
          packed into a tight corridor, like Egypt along the Nile, are much less forgiving than
          spread-out countries.
        </p>
        <p>
          The dashed rings sit at 1<span className="no-caps">σ</span>, 2
          <span className="no-caps">σ</span>, and 3<span className="no-caps">σ</span> from the true
          center: 100 on the dot, 85 halfway to the first ring, 50 on the first ring, and 25 on the
          second.
        </p>
        <ul className="about-bands" aria-label="Share emoji score bands">
          {SCORE_BANDS.map((band) => (
            <li key={band.range}>
              <span aria-hidden="true">{band.emoji}</span>
              <span>{band.range}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="about-section" aria-labelledby="about-modes">
        <h2 id="about-modes">Ways to play</h2>
        <ul className="about-list">
          <li>
            <a href={routeHref({ page: 'daily' })}>Daily</a>: five rounds for up to 500 points.
            Resets at midnight in your local time zone.
          </li>
          <li>
            <a href={routeHref({ page: 'random', category: null, year: null, metric: 'population' })}>
              Random
            </a>
            : pick a region, switch the target (people, forest, night lights, or cows), or jump to a
            past year with Time Travel.
          </li>
          <li>
            <a href={routeHref({ page: 'catalog', category: null, year: null })}>Catalog</a>: browse
            every territory with its center of mass, heat maps, and historical borders.
          </li>
        </ul>
      </section>

      <section className="about-section" aria-labelledby="about-notes">
        <h2 id="about-notes">Good to know</h2>
        <ul className="about-list">
          <li>
            Your progress stays in this browser by default. Sign in to save streaks, averages, and a
            full calendar on your <a href={routeHref({ page: 'account' })}>Account</a> page.
          </li>
          <li>
            Borders, population, and metric layers come from public global datasets. See the full
            list in <a href={routeHref({ page: 'sources' })}>Data sources</a>.
          </li>
        </ul>
      </section>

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
