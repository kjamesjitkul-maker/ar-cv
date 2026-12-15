// Dev server only: James's own labels and card text from the git-ignored private/content.ts, so his
// drafts can be tried on the phone before they are approved for this public repo. Production builds
// never include them: the import sits behind import.meta.env.DEV, which the build replaces with false,
// so the whole branch is dropped. Without the file, the placeholder content is used.

import type { MapContent } from '../stage/map-contract';

export interface LocalContent {
  map: MapContent;
  /** Card text by id: node ids, and 'centre' for About me. Missing ids get the placeholder line. */
  cards: Partial<Record<string, string>>;
}

export async function loadLocalContent(): Promise<LocalContent | null> {
  if (import.meta.env.DEV) {
    const files = import.meta.glob<LocalContent>('/private/content.ts', { import: 'default' });
    const load = files['/private/content.ts'];
    if (load) {
      try {
        return await load();
      } catch (error) {
        console.warn('[content] private/content.ts could not be loaded, so the placeholder is used', error);
      }
    }
  }
  return null;
}
