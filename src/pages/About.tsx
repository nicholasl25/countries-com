import { routeGame, routeHref, useRoute } from '../router'

const SCORE_BANDS = [
  { emoji: '🎯', range: '95+' },
  { emoji: '🟢', range: '80+' },
  { emoji: '🟡', range: '50+' },
  { emoji: '🟠', range: '20+' },
  { emoji: '🔴', range: 'under 20' },
] as const

export function About() {
  const game = routeGame(useRoute())
  const capitals = game === 'capitals'

  return (
    <div className="about rise">
      <h1 className="about-title">About</h1>

      <p className="about-lead">
        {capitals
          ? 'Click where you think the capital city sits. After you guess, the map shows the city, a short capital card, and how close you landed. South Africa and Bolivia count whichever official capital is closer. You can also aim with the arrow keys and press Enter.'
          : 'Click where a territory’s population balances out, not the geographic middle of its land. After you guess, a heat map reveals where people actually live. You can also aim with the arrow keys and press Enter.'}
      </p>

      <section className="about-section" aria-labelledby="about-scoring">
        <h2 id="about-scoring">Scoring</h2>
        {capitals ? (
          <p>
            Each round scores from 0 to 100 by how far the guess is from the capital. Larger countries
            forgive a wider miss than small ones. A guess on the city scores 100.
          </p>
        ) : (
          <>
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
          </>
        )}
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
          {capitals ? (
            <>
              <li>
                <a href={routeHref({ page: 'capitals' })}>Daily</a>: five capital rounds for up to 500
                points. Resets at midnight in your local time zone.
              </li>
              <li>
                <a
                  href={routeHref({
                    page: 'random',
                    game: 'capitals',
                    category: null,
                    year: null,
                    metric: 'capital',
                  })}
                >
                  Random
                </a>
                : pick a region and keep guessing capitals. Continents are not included.
              </li>
              <li>
                <a href={routeHref({ page: 'catalog', game: 'capitals', category: null, year: null })}>
                  Catalog
                </a>
                : browse every territory and play its capital.
              </li>
              <li>
                <a href={routeHref({ page: 'daily' })}>Countries-CoM</a>: the center-of-mass game, with
                people, forest, night lights, cows, and time travel.
              </li>
            </>
          ) : (
            <>
              <li>
                <a href={routeHref({ page: 'daily' })}>Daily</a>: five rounds for up to 500 points.
                Resets at midnight in your local time zone.
              </li>
              <li>
                <a
                  href={routeHref({
                    page: 'random',
                    game: 'com',
                    category: null,
                    year: null,
                    metric: 'population',
                  })}
                >
                  Random
                </a>
                : pick a region, switch the target (people, forest, night lights, or cows), or jump to
                a past year with Time Travel.
              </li>
              <li>
                <a href={routeHref({ page: 'catalog', game: 'com', category: null, year: null })}>
                  Catalog
                </a>
                : browse every territory with its center of mass, heat maps, and historical borders.
              </li>
              <li>
                <a href={routeHref({ page: 'capitals' })}>Countries-Cap</a>: a separate five-round game.
                Click the capital city. South Africa and Bolivia count whichever official capital is
                closer. Continents are not included.
              </li>
            </>
          )}
        </ul>
      </section>

      <section className="about-section" aria-labelledby="about-notes">
        <h2 id="about-notes">Good to know</h2>
        <ul className="about-list">
          <li>
            Your progress stays in this browser by default. Sign in to save today’s score, average,
            best, and a full calendar on your{' '}
            <a href={routeHref({ page: 'account', game })}>Account</a> page.
          </li>
          <li>
            Borders, population, and metric layers come from public global datasets. See the full
            list in <a href={routeHref({ page: 'sources', game })}>Data sources</a>.
          </li>
        </ul>
      </section>

      <p className="about-links">
        <a className="btn btn-primary" href={routeHref(capitals ? { page: 'capitals' } : { page: 'daily' })}>
          {capitals ? 'Play today’s Capitals Daily' : "Play today's Daily"}
        </a>
        <a className="about-sources-link" href={routeHref({ page: 'sources', game })}>
          Data sources
        </a>
      </p>
    </div>
  )
}
