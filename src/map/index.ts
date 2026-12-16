// The 3D map (interface: src/stage/map-contract.ts; notes: NOTES.md). ?map=<id> chooses the look, for
// example ?preview&map=cv-wall. The default is the 3D CV (cv/): James chose it on 16 Dec 2026, an exact
// copy of his CV that comes out of the page towards the reader. cv-wall and cv-holo are two variations
// of it. The earlier mind-map concepts stay reachable for comparison: the crown and the six in
// concepts/, all but the crown sharing core.ts. Each look is loaded only when chosen.

import type { CreateMap, MapContext, MapModule } from '../stage/map-contract';
import type { Concept } from './core';

export const CONCEPT_IDS = [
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

/** The look named in the page's address (?map=...), or the 3D CV. */
export function chosenConcept(): ConceptId {
  const id = new URLSearchParams(window.location.search).get('map');
  return (CONCEPT_IDS as readonly string[]).includes(id ?? '') ? (id as ConceptId) : 'cv';
}

type MindMapId = Exclude<ConceptId, 'cv' | 'cv-wall' | 'cv-holo' | 'crown'>;

async function loadConcept(id: MindMapId, context: MapContext): Promise<Concept> {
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
  if (id === 'cv' || id === 'cv-wall' || id === 'cv-holo') return (await import('./cv/cv-map')).createCvMap(context, id);
  if (id === 'crown') return (await import('./concepts/crown')).createCrownMap(context);
  const [{ createConceptMap }, concept] = await Promise.all([import('./core'), loadConcept(id, context)]);
  return createConceptMap(context, concept);
};
