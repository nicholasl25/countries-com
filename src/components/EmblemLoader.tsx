import { useId } from 'react'
import { EMBLEM_COM, EMBLEM_GUESS, EMBLEM_PATH_D, EMBLEM_RINGS } from '../emblem'

/** Compact animated Countries-CoM emblem shown while a map is fetching. */
export function EmblemLoader() {
  const clipId = useId()
  const gx = EMBLEM_GUESS.x
  const gy = EMBLEM_GUESS.y
  const cx = EMBLEM_COM.x
  const cy = EMBLEM_COM.y
  const arm = 0.72

  return (
    <svg
      className="emblem-loader"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clipId}>
          <path d={EMBLEM_PATH_D} />
        </clipPath>
      </defs>

      <path className="emblem-land" d={EMBLEM_PATH_D} />

      <g className="emblem-rings">
        {EMBLEM_RINGS.map((r, i) => (
          <circle
            key={`out-${r}`}
            className={`emblem-ring emblem-ring-${i + 1}`}
            cx={cx}
            cy={cy}
            r={r}
          />
        ))}
        <g clipPath={`url(#${clipId})`}>
          {EMBLEM_RINGS.map((r, i) => (
            <circle
              key={`in-${r}`}
              className={`emblem-ring emblem-ring-${i + 1} is-on-land`}
              cx={cx}
              cy={cy}
              r={r}
            />
          ))}
        </g>
      </g>

      <line className="emblem-link-halo" x1={gx} y1={gy} x2={cx} y2={cy} pathLength={1} />
      <line className="emblem-link" x1={gx} y1={gy} x2={cx} y2={cy} pathLength={1} />

      <g className="emblem-guess">
        <path
          className="emblem-x-halo"
          d={`M${gx - arm} ${gy - arm}L${gx + arm} ${gy + arm}M${gx + arm} ${gy - arm}L${gx - arm} ${gy + arm}`}
        />
        <path
          className="emblem-x"
          d={`M${gx - arm} ${gy - arm}L${gx + arm} ${gy + arm}M${gx + arm} ${gy - arm}L${gx - arm} ${gy + arm}`}
        />
      </g>

      <circle className="emblem-pulse" cx={cx} cy={cy} r={1.6} />
      <circle className="emblem-com-halo" cx={cx} cy={cy} r={1.8} />
      <circle className="emblem-com" cx={cx} cy={cy} r={1.15} />
    </svg>
  )
}
