// General placeholder content: the right shape and size, no real names. The real
// text comes later, once James has written and approved it (the repo is public).
// The shape follows James's three parts (15 Dec 2026): 6 items, 6 items and 3 items.
// On the dev server, private/content.ts (git-ignored) can replace it: see local.ts.

import type { MapCategory, MapContent, MapNodeContent, MapPart } from '../stage/map-contract';

const names: Record<MapCategory, string> = {
  work: 'Work',
  research: 'Research',
  founder: 'Founder',
  education: 'Education',
  extra: 'Extra',
};

/** Each part with the categories of its items (the categories only tint the other map concepts). */
const plan: [MapPart, MapCategory[]][] = [
  [{ id: 'background', label: 'Background' }, ['education', 'work', 'work', 'research', 'research', 'research']],
  [{ id: 'obsessions', label: 'Obsessions' }, ['extra', 'founder', 'founder', 'extra', 'extra', 'founder']],
  [{ id: 'next', label: "What's next" }, ['extra', 'extra', 'extra']],
];

export const placeholderContent: MapContent = {
  centre: { label: 'James' },
  parts: plan.map(([part]) => part),
  nodes: plan.flatMap(([part, categories]) =>
    categories.map(
      (category, i): MapNodeContent => ({ id: `${part.id}-${i + 1}`, label: `${part.label} ${i + 1}`, category, part: part.id }),
    ),
  ),
};

export const categoryNames = names;
