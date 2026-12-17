// Every tunable number in one place. Sizes are in sheet widths: 1 = the width of
// the printed sheet (21 cm on A4).
//
// Some values can be changed from the address bar while testing on a phone, for
// example ?mincf=0.0001&beta=500&steady=2&face=0.5. They are read once on load.

import type { SteadySettings } from './ar/steady';

const params = new URLSearchParams(location.search);

function numberParam(name: string, fallback: number, min: number, max: number): number {
  const raw = params.get(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** ?res=: the camera picture's size in landscape terms, or null for the browser's own default. */
function cameraSize(raw: string | null): { width: number; height: number } | null {
  if (raw === '480') return null;
  if (raw === '1080') return { width: 1920, height: 1080 };
  return { width: 1280, height: 720 };
}

/** The hold against a trembling hand (see steady below), its thresholds scaled by strength; 0 turns it off. */
function steadySettings(strength: number): SteadySettings | null {
  if (strength <= 0) return null;
  return {
    positionWindow: 0.6,
    tiltWindow: 3,
    tiltTrim: 0.4,
    move: 0.05 * strength,
    depth: 0.12 * strength,
    roll: 4 * strength,
    tilt: 20 * strength,
    startTime: 0.1,
    followRate: 5,
    tiltRate: 3,
    rampTime: 0.3,
    settle: 0.3,
    settleTime: 0.3,
  };
}

/** The smallest and largest the map can be, in map scale (see mapScale). */
const SCALE_MIN = 0.5;
const SCALE_MAX = 6;

export const config = {
  /** Height ÷ width of the printed sheet (A4 portrait). */
  sheetAspect: 297 / 210,

  /**
   * How big the map is over the sheet: one map unit is this many sheet widths when a view opens.
   * The map was designed at 1 (the brain about 18 cm long); James asked for it much bigger on
   * 16 Dec 2026, so 2 (about 37 cm long, 34 cm tall). The no-camera view uses it too, so both views
   * show the same map on the same sheet. ?size=
   */
  mapScale: numberParam('size', 2, SCALE_MIN, SCALE_MAX),

  /**
   * Pinching with two fingers in the AR view (or the mouse wheel on a computer) resizes the map about
   * the sheet's centre, between these map scales. followRate: how quickly the map follows, per second.
   * The no-camera view zooms its camera instead (OrbitControls' own pinch).
   */
  zoom: { min: SCALE_MIN, max: SCALE_MAX, followRate: 22 },

  /** Never render with more pixels per CSS pixel than this (iPhones report 3). */
  maxPixelRatio: 2,

  /**
   * The camera picture MindAR tracks in. MindAR asks for none, so phones give 640 x 480, and a sheet a
   * metre away is then only about 100 px wide: James found tracking shaky and lost when he stepped back
   * (16 Dec 2026). 1280 x 720 shows the sheet twice as big in pixels on a phone held upright, so it
   * should track from about twice as far, at some cost in speed. ?res=480 (the old default), 720, 1080.
   * Ideal values only: a camera that cannot give them gives the nearest it can.
   */
  camera: cameraSize(params.get('res')),

  tracking: {
    /** MindAR's smoothing filter. Lower cuts jitter when still (MindAR default 0.001). ?mincf= */
    filterMinCF: numberParam('mincf', 0.0005, 0.000001, 1),
    /** Higher cuts lag when moving (MindAR default 1000). ?beta= */
    filterBeta: numberParam('beta', 1000, 0, 100000),
    /** Frames the sheet must be seen before it counts as found (MindAR default 5). */
    warmupTolerance: 3,
    /** Frames the sheet may be missing before it counts as lost (MindAR default 5). */
    missTolerance: 6,
  },

  /**
   * The shown map holds still while the tracked sheet only trembles, and glides after it when the phone
   * really moves (src/ar/steady.ts). James, 17 Dec 2026: the copy came out "very shaky"; every hand shakes,
   * and it should "just be there" instead of reacting to every shake. At strength 1 it follows once the
   * sheet has moved 5 % of its distance across the view (about 3 degrees of a turning phone, more than a
   * hand sways while it holds still), 12 % towards or away, turned 4 degrees in its own plane, or tilted
   * 20 degrees (MindAR's tilt is very noisy; a turning phone needs no tilt change, see steady.ts). On
   * MindAR poses recorded from a shaking simulated camera it held the copy completely still, where the old
   * smoothing moved it about 38 px a frame. ?steady= sets the strength: 2 holds through twice as much,
   * 0 turns the hold off and goes back to gliding a little every frame at followRate.
   */
  steady: steadySettings(numberParam('steady', 1, 0, 4)),

  /** With the hold off (?steady=0): how quickly the shown map catches up, per second. Lower is smoother. ?smooth= */
  followRate: numberParam('smooth', 14, 1, 60),

  /**
   * 0: the map stays fixed on the paper and the reader can walk around it.
   * 1: the map turns to face the phone. In between: a partial turn. ?face=
   */
  followStrength: numberParam('face', 0, 0, 1),

  /** After the sheet is lost, the map holds still this long before fading out (ms). */
  lostHoldMs: 500,

  /** If the camera is open but tracking has not started after this long, give up (ms). */
  startTimeoutMs: 30_000,

  /** A tap moves at most this far (px) and lasts at most this long (ms); anything else is a drag. */
  tap: { maxMove: 10, maxMs: 300 },
};

/** ?debug draws the sheet's outline, the axes and the map's allowed space. */
export const debug = params.has('debug');
