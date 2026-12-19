// Which look the page shows (?map=<id>), on its own so the app can read it without loading any look.
// The default is the website view (site/, James, 19 Dec 2026).

export const CONCEPT_IDS = [
  'site',
  'cv',
  'cv-wall',
  'cv-holo',
  'crown',
  'brain',
  'synapse',
  'hologram',
  'tree',
  'galaxy',
  'orbits',
] as const;
export type ConceptId = (typeof CONCEPT_IDS)[number];

/** The look named in the page's address (?map=...), or the website view. */
export function chosenConcept(): ConceptId {
  const id = new URLSearchParams(window.location.search).get('map');
  return (CONCEPT_IDS as readonly string[]).includes(id ?? '') ? (id as ConceptId) : 'site';
}
