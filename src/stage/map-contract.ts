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

/**
 * One of the CV's big parts (James, 15 Dec 2026: Background, Obsessions, What's next). A map that
 * shows parts opens with them as a menu; tapping one dives into it and shows its items. Maps that
 * do not show parts ignore them.
 */
export interface MapPart {
  /** Stable id, distinct from every node id and from CENTRE_ID. pick() returns it for the part itself. */
  id: string;
  /** One or two words. */
  label: string;
}

export interface MapNodeContent {
  /** Stable id, used for tapping and for the card. */
  id: string;
  /** Two or three words. */
  label: string;
  category: MapCategory;
  /** The id of the part it belongs to, when MapContent.parts is given. */
  part?: string;
  /** Optional thumbnail (WebP), as a URL the app has already resolved. */
  thumb?: string;
}

export interface MapContent {
  /** The centre: James's photo and the label under it. */
  centre: { label: string; photo?: string };
  /** Optional: the big parts, in CV order. When given, every node names its part and the nodes are in part order. */
  parts?: MapPart[];
  /**
   * In CV order, which is also the order the cards browse in. At most 15, and at most 6 in one part
   * (James, 15 Dec 2026: three parts replace the 12-bubble cap; each view still shows 6 or fewer).
   */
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
  /**
   * How many sheet widths one map unit is right now: config.mapScale, then the reader's pinch in AR.
   * A map that starts from the real paper (the 3D CV peels off the page) needs it to match the sheet;
   * other maps can ignore it.
   */
  scale: number;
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
   * The app also sizes root about the sheet's centre (config.mapScale, and the reader's pinch in AR;
   * James, 16 Dec 2026), so a map unit can be several sheet widths: keep every size in map units and
   * work out sizes on screen from the camera, never from a fixed scale.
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
  /**
   * Optional. The app calls it first with every id pick() returned. Return true when the map
   * handled the tap itself (a part: dive into it; the photo while inside a part: back to the
   * parts), so the app opens no card and closes an open one. Return false to let the app open
   * the card for that id. Maps without it get a card for every tap.
   */
  tap?(id: string): boolean;
  /**
   * Bring one node forward and dim the rest (id), or return to normal (null). The app shows the HTML card.
   * A map with parts also shows the node's part, so browsing the cards carries on into the next part.
   */
  focus(id: string | null): void;
  /** Optional. Desktop no-camera view only: the node under the mouse pointer (as pick() found it), or null. Light it up slightly. */
  hover?(id: string | null): void;
  /**
   * Optional. AR only: one finger dragging across the view (James, 16 Dec 2026: drag turns the map).
   * dx and dy: how far the finger moved since the last call, as a fraction of the view's height, with
   * right and down positive. done: the finger lifted, or a second finger turned the drag into a pinch.
   * The no-camera view turns its own camera instead.
   */
  drag?(dx: number, dy: number, done: boolean): void;
  /**
   * Optional. A drag is starting: the ray through the point where the finger (or the mouse) went down.
   * The app calls it just before the first drag() of each drag. Return true when the map uses this drag
   * itself (the website view scrolls the page under the finger): the no-camera view then sends the drag
   * to drag() instead of turning its camera, and the mouse wheel there scrolls too.
   */
  press?(raycaster: Raycaster): boolean;
  /**
   * Optional. A long press (config.tap.holdMs without moving): the ray through the finger (or the mouse).
   * Return true when the map picked up a part of itself there to move it by hand (the website view: one of
   * its windows; James, 20 Dec 2026: "long press and drag the screen around"). The app then calls carry()
   * every frame until the finger lifts, and drop() once; no drag, tap or room-view move happens meanwhile.
   * In the room view a long press the map does not take picks up the whole copy, as before (grab()).
   */
  lift?(raycaster: Raycaster): boolean;
  /** Optional, with lift(): the ray through the finger now (it may have moved, or the phone turned). */
  carry?(raycaster: Raycaster): void;
  /** Optional, with lift(): the finger lifted, or the press was cancelled. */
  drop?(): void;
  /**
   * Optional. True while the map still shows something after hide(), such as a section of the 3D CV
   * brought close to read: in AR, taps then still reach pick() and tap() while the sheet is lost.
   */
  readonly holding?: boolean;
  /**
   * Optional. The room view only (no printed CV; the reader places the copy): true when this ray hits the
   * copy itself, so a long press there picks it up to move it. Maps without it are picked up wherever
   * pick() finds something.
   */
  grab?(raycaster: Raycaster): boolean;
  /**
   * Optional. The room view only: the copy was moved by hand, so turn it to face the reader again from
   * where it is now.
   */
  reaim?(): void;
  /**
   * Optional. Where the no-camera view looks, in map units: the point it turns round and the radius
   * of a sphere round that point that should fit on screen. With `box` (its width and height, facing the
   * view, centred on the point), that box fits on screen instead, whatever the screen's shape; the sphere
   * then only sets how near pinching in may come. Without it, the view frames the mind maps.
   */
  readonly view?: { target: [number, number, number]; radius: number; box?: [number, number] };
  /** Free every geometry, material and texture. */
  dispose(): void;
}

export type CreateMap = (context: MapContext) => MapModule | Promise<MapModule>;
