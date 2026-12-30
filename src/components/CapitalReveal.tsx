import { useEffect, useState } from 'react'
import { capitalFact } from '../capitalFacts'
import { fetchCapitalWiki, type CapitalWiki } from '../capitalWiki'
import { formatPercent } from '../daily'

type Props = {
  capitalName: string
  territoryId: string
  territoryName: string
  population?: number | null
  score: number
  distanceKm: number
  otherCapitals?: string[]
  onClose: () => void
}

/** In-map Capitals reveal: city photo, short fact, and the round numbers. */
export function CapitalReveal({
  capitalName,
  territoryId,
  territoryName,
  population,
  score,
  distanceKm,
  otherCapitals = [],
  onClose,
}: Props) {
  const [wiki, setWiki] = useState<CapitalWiki | null>(null)
  const [wikiState, setWikiState] = useState<'loading' | 'ready' | 'missing'>('loading')
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => {
    const ac = new AbortController()
    fetchCapitalWiki(capitalName, territoryName, ac.signal).then((info) => {
      if (ac.signal.aborted) return
      setWiki(info)
      setWikiState(info ? 'ready' : 'missing')
    })
    return () => ac.abort()
  }, [capitalName, territoryName])

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const showImage = Boolean(wiki?.imageUrl) && !imageFailed
  const fact = capitalFact(territoryId, capitalName)

  return (
    <aside className="capital-reveal" role="dialog" aria-label={`${capitalName} capital`}>
      <button type="button" className="capital-reveal-close" aria-label="Close" onClick={onClose}>
        ×
      </button>
      <div className={`capital-reveal-photo${showImage ? '' : ' is-empty'}`}>
        {showImage ? (
          <img
            src={wiki!.imageUrl!}
            alt=""
            onError={() => setImageFailed(true)}
          />
        ) : (
          <span>{wikiState === 'loading' ? '' : capitalName.slice(0, 1)}</span>
        )}
      </div>
      <div className="capital-reveal-body">
        <p className="capital-reveal-name">{capitalName}</p>
        {fact && <p className="capital-reveal-blurb">{fact}</p>}
        {otherCapitals.length > 0 && (
          <p className="capital-reveal-others">Also {otherCapitals.join(', ')}</p>
        )}
        <dl className="capital-reveal-facts">
          <div>
            <dt>Score</dt>
            <dd>{formatPercent(score)}</dd>
          </div>
          <div>
            <dt>Distance</dt>
            <dd>{distanceKm < 1 ? '< 1 km' : `${distanceKm.toFixed(0)} km`}</dd>
          </div>
          {population != null && population > 0 && (
            <div>
              <dt>Population</dt>
              <dd>{population.toLocaleString()}</dd>
            </div>
          )}
        </dl>
        {wiki?.pageUrl && (
          <a className="capital-reveal-link" href={wiki.pageUrl} target="_blank" rel="noreferrer">
            Wikipedia ›
          </a>
        )}
      </div>
    </aside>
  )
}
