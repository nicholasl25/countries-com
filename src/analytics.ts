/**
 * Privacy-friendly analytics via GoatCounter (free for personal sites).
 * Set `VITE_GOATCOUNTER_SITE` to your GoatCounter code (the subdomain), e.g.
 * `countries-com` for https://countries-com.goatcounter.com — with no value,
 * nothing is loaded or sent.
 */

import { onRouteChange } from './router'

type GoatCounter = {
  count?: (vars?: { path?: string; title?: string; event?: boolean; no_session?: boolean }) => void
  no_onload?: boolean
  allow_local?: boolean
}

declare global {
  interface Window {
    goatcounter?: GoatCounter
  }
}

const SITE = (import.meta.env.VITE_GOATCOUNTER_SITE ?? '').trim()

function pagePath(): string {
  return `${location.pathname}${location.search}` || '/'
}

function whenReady(run: (count: NonNullable<GoatCounter['count']>) => void) {
  if (!SITE) return
  const existing = window.goatcounter?.count
  if (existing) {
    run(existing)
    return
  }
  // The script is async; wait for it once.
  const started = Date.now()
  const wait = window.setInterval(() => {
    const count = window.goatcounter?.count
    if (count) {
      window.clearInterval(wait)
      run(count)
    } else if (Date.now() - started > 8000) {
      window.clearInterval(wait)
    }
  }, 50)
}

/** Load the GoatCounter script once and track History API navigations. */
export function initAnalytics() {
  if (!SITE || typeof document === 'undefined') return
  if (document.querySelector('script[data-goatcounter]')) return

  window.goatcounter = {
    ...(window.goatcounter ?? {}),
    no_onload: true,
    // Local testing only counts if you set VITE_GOATCOUNTER_ALLOW_LOCAL=1.
    allow_local: import.meta.env.VITE_GOATCOUNTER_ALLOW_LOCAL === '1',
  }

  const script = document.createElement('script')
  script.async = true
  script.src = 'https://gc.zgo.at/count.js'
  script.dataset.goatcounter = `https://${SITE}.goatcounter.com/count`
  document.head.appendChild(script)

  let lastPath = ''
  const trackPage = () => {
    const path = pagePath()
    if (path === lastPath) return
    lastPath = path
    whenReady((count) => count({ path, title: document.title }))
  }
  trackPage()
  onRouteChange(trackPage)
}

/** A named action in the dashboard’s Events list (not a URL). */
export function trackEvent(name: string, title?: string) {
  whenReady((count) =>
    count({
      path: name,
      title,
      event: true,
      // Count every play, even two guesses in a row.
      no_session: true,
    }),
  )
}
