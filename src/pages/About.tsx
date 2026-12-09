import { routeHref } from '../router'

export function About() {
  return (
    <div className="about rise">
      <h1 className="about-title">About</h1>
      <div className="about-body">
        <p>
          Countries.CoM is a map game. You get a country or region, and you click where you think the
          population center of mass is — the balance point of where people live, not the geographic
          middle of the land.
        </p>
        <p>
          Closer guesses score higher. Places where people pile into a small area are less forgiving
          than ones where the population is spread out.
        </p>
        <p>
          Play the Daily (five new rounds each day), try Random, or open the Catalog if you want to
          see the answers and heat maps.
        </p>
        <p className="about-links">
          <a href={routeHref({ page: 'daily' })}>Play today&apos;s Daily</a>
          <span aria-hidden="true"> · </span>
          <a href={routeHref({ page: 'sources' })}>Data sources</a>
        </p>
      </div>
    </div>
  )
}
