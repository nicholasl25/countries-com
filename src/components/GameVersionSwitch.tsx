import { peerRoute, routeGame, routeHref, type Route } from '../router'

type Props = {
  route: Route
}

/** White button to the other game's version of this Random or Catalog page. */
export function GameVersionLink({ route }: Props) {
  const peer = peerRoute(route)
  if (!peer) return null
  const label = routeGame(route) === 'capitals' ? 'Countries-CoM version' : 'Countries-Cap version'
  return (
    <a className="btn game-version-btn" href={routeHref(peer)}>
      {label}
    </a>
  )
}

/** Catalog pages keep the version button on its own row under the grid. */
export function GameVersionSwitch({ route }: Props) {
  if (!peerRoute(route)) return null
  return (
    <p className="game-version">
      <GameVersionLink route={route} />
    </p>
  )
}
