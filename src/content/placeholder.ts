// General placeholder content: the right shape and size, no real names. The real
// text comes later, once James has written and approved it (the repo is public).

import type { MapCategory, MapContent } from '../stage/map-contract';

const plan: [MapCategory, number][] = [
  ['work', 3],
  ['research', 3],
  ['founder', 2],
  ['education', 2],
  ['extra', 2],
];

const names: Record<MapCategory, string> = {
  work: 'Work',
  research: 'Research',
  founder: 'Founder',
  education: 'Education',
  extra: 'Extra',
};

export const placeholderContent: MapContent = {
  centre: { label: 'James' },
  nodes: plan.flatMap(([category, count]) =>
    Array.from({ length: count }, (_, i) => ({
      id: `${category}-${i + 1}`,
      label: `${names[category]} ${i + 1}`,
      category,
    })),
  ),
};

export const categoryNames = names;
