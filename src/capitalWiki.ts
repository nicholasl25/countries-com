/** Wikipedia photo + short blurb for a capital city, fetched after a Capitals guess. */

export type CapitalWiki = {
  title: string
  blurb: string
  imageUrl: string | null
  pageUrl: string
}

const WIKI_HEADERS = { Accept: 'application/json' }

type WikiSummary = {
  type?: string
  title?: string
  description?: string
  extract?: string
  thumbnail?: { source?: string }
  content_urls?: { desktop?: { page?: string } }
}

function wikiTitlePath(title: string): string {
  return encodeURIComponent(title.replace(/ /g, '_'))
}

function firstSentence(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  const match = trimmed.match(/^.+?[.!?](?=\s|$)/)
  return (match ? match[0] : trimmed).slice(0, 180)
}

function briefBlurb(summary: WikiSummary, fallback: string): string {
  const description = summary.description?.trim()
  if (description) return description.charAt(0).toUpperCase() + description.slice(1)
  if (summary.extract) return firstSentence(summary.extract)
  return fallback
}

function looksLikeCity(summary: WikiSummary, capital: string): boolean {
  if (!summary.title || summary.type === 'disambiguation') return false
  const hay = `${summary.title} ${summary.description ?? ''} ${summary.extract ?? ''}`.toLowerCase()
  const needle = capital.toLowerCase().replace(/\./g, '')
  return hay.includes(needle) || hay.includes(summary.title.toLowerCase())
}

async function wikiJson<T>(url: string, signal: AbortSignal): Promise<T | null> {
  try {
    const res = await fetch(url, { signal, headers: WIKI_HEADERS })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

async function searchTitles(query: string, signal: AbortSignal): Promise<string[]> {
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: '5',
    format: 'json',
    origin: '*',
  })
  const data = await wikiJson<{ query?: { search?: { title: string }[] } }>(
    `https://en.wikipedia.org/w/api.php?${params}`,
    signal,
  )
  return data?.query?.search?.map((hit) => hit.title) ?? []
}

async function pageSummary(title: string, signal: AbortSignal): Promise<WikiSummary | null> {
  return wikiJson<WikiSummary>(`https://en.wikipedia.org/api/rest_v1/page/summary/${wikiTitlePath(title)}`, signal)
}

function preferredTitles(capital: string, place: string): string[] {
  if (capital === 'Washington' && /united states/i.test(place)) return ['Washington, D.C.']
  return []
}

/** Look up a capital's Wikipedia photo and a one-line description. */
export async function fetchCapitalWiki(
  capital: string,
  place: string,
  signal: AbortSignal,
): Promise<CapitalWiki | null> {
  const fallback = `Capital of ${place}.`
  const titles = [
    ...preferredTitles(capital, place),
    ...(await searchTitles(`${capital}, ${place}`, signal)),
    ...(await searchTitles(`${capital} ${place}`, signal)),
    capital,
  ]
  const seen = new Set<string>()
  for (const title of titles) {
    if (signal.aborted) return null
    const key = title.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const summary = await pageSummary(title, signal)
    if (!summary || !looksLikeCity(summary, capital)) continue
    return {
      title: summary.title ?? capital,
      blurb: briefBlurb(summary, fallback),
      imageUrl: summary.thumbnail?.source ?? null,
      pageUrl: summary.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${wikiTitlePath(title)}`,
    }
  }
  return null
}
