// The 3D map (interface: src/stage/map-contract.ts; notes: NOTES.md). While James picks a direction,
// ?map=<id> chooses one of seven concepts, for example ?preview&map=brain. The crown is the default.
// Each concept is its own file in concepts/, loaded only when chosen. All but the crown share core.ts
// (labels, tapping, fades, focus, hover, the grow-in clock and the allowed space).

import type { CreateMap, MapContext, MapModule } from '../stage/map-contract';
import type { Concept } from './core';

export const CONCEPT_IDS = ['crown', 'brain', 'synapse', 'hologram', 'tree', 'galaxy', 'orbits'] as const;
export type ConceptId = (typeof CONCEPT_IDS)[number];

/** The concept named in the page's address (?map=...), or the crown. */
export function chosenConcept(): ConceptId {
  const id = new URLSearchParams(window.location.search).get('map');
  return (CONCEPT_IDS as readonly string[]).includes(id ?? '') ? (id as ConceptId) : 'crown';
}

async function loadConcept(id: Exclude<ConceptId, 'crown'>, context: MapContext): Promise<Concept> {
  switch (id) {
    case 'brain':
      return (await import('./concepts/brain')).brain(context.content.parts);
    case 'synapse':
      return (await import('./concepts/synapse')).synapse();
    case 'hologram':
      return (await import('./concepts/hologram')).hologram();
    case 'tree':
      return (await import('./concepts/tree')).tree();
    case 'galaxy':
      return (await import('./concepts/galaxy')).galaxy();
    case 'orbits':
      return (await import('./concepts/orbits')).orbits();
  }
}

export const createMap: CreateMap = async (context: MapContext): Promise<MapModule> => {
  const id = chosenConcept();
  if (id === 'crown') return (await import('./concepts/crown')).createCrownMap(context);
  const [{ createConceptMap }, concept] = await Promise.all([import('./core'), loadConcept(id, context)]);
  return createConceptMap(context, concept);
};
