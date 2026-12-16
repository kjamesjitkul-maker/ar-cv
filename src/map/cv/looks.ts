// The 3D CV's looks (?map=cv, ?map=cv-wall, ?map=cv-holo). All three peel the same copy off the page
// and bring it towards the reader; they differ in where the sections come to rest and how they are drawn.

import type { PieceKind } from './assets';
import type { Style } from './shaders';

/** Where a section comes to rest in the copy, in page units (the page is 1 wide, +y up, +z towards the reader). */
export interface SectionPlace {
  x: number;
  y: number;
  z: number;
  /** Turn about the copy's up axis, in radians; positive turns its face towards the copy's right. */
  turn: number;
}

export interface Look {
  style: Style;
  /**
   * The copy's width at rest, in map units. The app shows the map at 2 sheet widths per map unit by
   * default, so 0.55 makes the copy 1.1 times as wide as the real page, and it is nearer the reader too.
   */
  width: number;
  /** How far the copy comes out of the page: this share of the way from the page to the reader. */
  lift: number;
  /** The page's opacity once the pieces have lifted off it. */
  sheetOpacity: number;
  /** Each section rests on its own paper panel, for a look with no page behind it. */
  panels: boolean;
  /** Lifted pieces cast soft shadows on the page (only when they stay over it). */
  shadows: boolean;
  /** Radius of a sphere round the copy's centre that holds all of it at rest, in page units. */
  reach: number;
  /** Where a section rests, from its centre on the page. */
  place(id: string, x: number, y: number): SectionPlace;
  /** How far a piece stands out from its section, in page units. */
  depth(kind: PieceKind): number;
}

/** Pop-out: the default. The copy keeps the page's layout and comes apart in depth, the header nearest. */
const popout: Look = {
  style: 'paper',
  width: 0.55,
  lift: 0.32,
  sheetOpacity: 1,
  panels: false,
  shadows: true,
  reach: 1.05,
  place: (id, x, y) => ({ x, y, z: id === 'header' ? 0.05 : x > 0 ? 0.025 : 0, turn: 0 }),
  depth: (kind) => ({ block: 0.045, heading: 0.085, title: 0.1, name: 0.13, photo: 0.17 })[kind],
};

/** Wall: the sections spread apart into a wall of paper panels that curves round the reader; the page behind goes. */
const SPREAD_X = 1.45;
const SPREAD_Y = 1.16;
const CURVE = 0.6;
const wall: Look = {
  style: 'paper',
  width: 0.5,
  lift: 0.32,
  sheetOpacity: 0,
  panels: true,
  shadows: false,
  reach: 1.15,
  place: (id, x, y) => {
    const header = id === 'header';
    const sx = x * SPREAD_X;
    return {
      x: sx,
      y: y * SPREAD_Y + (header ? 0.04 : 0),
      z: CURVE * sx * sx + (header ? 0.08 : 0),
      turn: -Math.atan(2 * CURVE * sx),
    };
  },
  depth: (kind) => ({ block: 0, heading: 0.03, title: 0.04, name: 0.06, photo: 0.09 })[kind],
};

/** Hologram: the pop-out's layout as glowing cyan type on dark glass. */
const holo: Look = { ...popout, style: 'holo', shadows: false };

export const LOOKS = { cv: popout, 'cv-wall': wall, 'cv-holo': holo } as const;
export type LookId = keyof typeof LOOKS;
