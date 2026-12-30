import facts from './capitalFacts.json'

const FACTS = facts as Record<string, string>

/** Short sourced note for a Capitals reveal card, if one is on file. */
export function capitalFact(territoryId: string, capitalName: string): string | null {
  return FACTS[`${territoryId}:${capitalName}`] ?? null
}
