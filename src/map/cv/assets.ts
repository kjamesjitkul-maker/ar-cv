// The 3D CV's material: a sharp picture of the real CV page (phone number and email blanked out) and
// the box of each part on it. Both come from tools/cv/make-cv.swift (npm run cv); the boxes start
// from tools/cv/regions.json.

import * as THREE from 'three';
import layout from '../../assets/cv/layout.json';
import pageUrl from '../../assets/cv/page.png?url';

/** photo: round, closest to the reader. name, title: big type. heading: a section's title and rule. block: a section's text. */
export type PieceKind = 'photo' | 'name' | 'title' | 'heading' | 'block';

export interface PieceDef {
  id: string;
  /** Parts with the same section move together when tapped. */
  section: string;
  kind: PieceKind;
  label: string;
  /** [left, top, right, bottom] as fractions of the page's width and height, from its top-left corner. */
  rect: [number, number, number, number];
}

/** Height ÷ width of the CV page. */
export const PAGE_ASPECT: number = layout.aspect;

export const PIECES: readonly PieceDef[] = layout.pieces as PieceDef[];

let request: Promise<THREE.Texture> | null = null;

/**
 * Loads the page picture once; every view uses the same texture object (each renderer uploads its own
 * copy, and dispose() frees only that copy). Safe to call early, so the picture loads while the reader
 * is still on the landing card.
 */
export function loadPage(): Promise<THREE.Texture> {
  if (!request) {
    const attempt = new THREE.TextureLoader().loadAsync(pageUrl).then((texture) => {
      texture.colorSpace = THREE.NoColorSpace; // the shaders use the stored sRGB values as they are (shaders.ts)
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      return texture;
    });
    attempt.catch(() => {
      if (request === attempt) request = null; // let a later view try again
    });
    request = attempt;
  }
  return request;
}
