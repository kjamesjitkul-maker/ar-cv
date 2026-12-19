// The 3D map (interface: src/stage/map-contract.ts; notes: NOTES.md). ?map=<id> chooses the look, for
// example ?preview&map=cv-wall. The default is the website view (site/, James, 19 Dec 2026): the CV turns
// into his website, a big floating window above the page, whose projects open at its side. Before it, the
// default was the 3D CV (cv/, 16 Dec 2026), an exact copy of his CV that comes out of the page towards
// the reader; ?map=cv still shows it. cv-wall and cv-holo are two variations of it. The earlier mind-map concepts stay reachable for comparison: the crown and the six in
// concepts/, all but the crown sharing core.ts. Each look is loaded only when chosen.

import type { CreateMap, MapContext, MapModule } from '../stage/map-contract';
import { chosenConcept, type ConceptId } from './choice';
import type { Concept } from './core';

export { CONCEPT_IDS, chosenConcept, type ConceptId } from './choice';

type MindMapId = Exclude<ConceptId, 'site' | 'cv' | 'cv-wall' | 'cv-holo' | 'crown'>;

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
  if (id === 'site') return (await import('./site/site-map')).createSiteMap(context);
  if (id === 'cv' || id === 'cv-wall' || id === 'cv-holo') return (await import('./cv/cv-map')).createCvMap(context, id);
  if (id === 'crown') return (await import('./concepts/crown')).createCrownMap(context);
  const [{ createConceptMap }, concept] = await Promise.all([import('./core'), loadConcept(id, context)]);
  return createConceptMap(context, concept);
};
