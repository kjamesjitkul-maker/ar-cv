// The seam between the AR app and the 3D map.
//
// The app owns the camera, tracking, the sheet found and lost events, the
// no-camera view, tapping and the HTML cards. The map module owns everything
// drawn above the paper. The map is designed separately (docs/map-design-brief.md)
// and delivered as a folder that replaces src/map/ (docs/map-export.md). Its
// src/map/index.ts must export `createMap`, typed as CreateMap below.

import type { Camera, Object3D, Raycaster, WebGLRenderer } from 'three';

/** The five categories. Each gets a faint tint. */
export type MapCategory = 'work' | 'research' | 'founder' | 'education' | 'extra';

export interface MapNodeContent {
  /** Stable id, used for tapping and for the card. */
  id: string;
  /** Two or three words. */
  label: string;
  category: MapCategory;
  /** Optional thumbnail (WebP), as a URL the app has already resolved. */
  thumb?: string;
}

export interface MapContent {
  /** The centre: James's photo and the label under it. */
  centre: { label: string; photo?: string };
  /** In CV order, which is also the order the cards browse in. At most 12. */
  nodes: MapNodeContent[];
}

export interface MapContext {
  /** 'ar': drawn over the camera, pinned to the printed sheet. 'preview': the no-camera view, on a virtual sheet. */
  mode: 'ar' | 'preview';
  /** The renderer that will draw the map, for example to read renderer.capabilities. Do not change its settings. */
  renderer: WebGLRenderer;
  content: MapContent;
  /** True when the reader's system asks for reduced motion: no idle motion, and fades instead of zooms. */
  reducedMotion: boolean;
}

export interface MapFrame {
  /** Seconds since the previous frame, at most 0.1. */
  dt: number;
  /** Seconds since the app started drawing this map. */
  time: number;
  /** The camera drawing this frame. Turn the photo and the labels towards its world position. */
  camera: Camera;
}

/** The id pick() returns, and focus() accepts, for the photo in the centre. */
export const CENTRE_ID = 'centre';

export interface MapModule {
  /**
   * Everything the map draws, in map space:
   * - origin at the centre of the printed sheet, on the paper;
   * - +X towards the sheet's right edge, +Y up out of the paper, +Z towards its bottom edge;
   * - 1 unit = the sheet's width (21 cm on A4), so the sheet spans x -0.5 to 0.5 and z -0.707 to 0.707.
   * +Z (the reader's side) is the map's front: with followStrength 1 the app keeps it towards the phone.
   * The app places root on the tracked sheet. Animate root's children, not root itself.
   */
  readonly root: Object3D;
  /**
   * The sheet was found. first is true the first time this map is shown: play the full grow-in.
   * false means it was found again after being lost: a short fade back in is enough.
   * The no-camera view calls show(true) once, as soon as it opens.
   */
  show(first: boolean): void;
  /** The sheet was lost (the app has already held still for 0.5 s), or the view is closing: fade out. */
  hide(): void;
  /** Called every frame before drawing, also while hidden. Keep it cheap: no allocations. */
  update(frame: MapFrame): void;
  /** Tapping: the id of the node this ray hits (CENTRE_ID for the photo), or null. Use generous invisible hit areas. */
  pick(raycaster: Raycaster): string | null;
  /** Bring one node forward and dim the rest (id), or return to normal (null). The app shows the HTML card. */
  focus(id: string | null): void;
  /** Optional. Desktop no-camera view only: the node under the mouse pointer (as pick() found it), or null. Light it up slightly. */
  hover?(id: string | null): void;
  /** Free every geometry, material and texture. */
  dispose(): void;
}

export type CreateMap = (context: MapContext) => MapModule | Promise<MapModule>;
