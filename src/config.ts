// Every tunable number in one place. Sizes are in sheet widths: 1 = the width of
// the printed sheet (21 cm on A4).
//
// Some values can be changed from the address bar while testing on a phone, for
// example ?mincf=0.0001&beta=500&hold=follow&face=0.5. They are read once on load.

import type { CameraSteadySettings } from './ar/camera-steady';
import type { RoomSettings } from './ar/room-place';
import type { SteadySettings } from './ar/steady';
import type { AnchorSettings } from './ar/world-hold';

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

/**
 * The hold against a trembling hand (see steady below): hold 'still' (the default) or 'follow', whose
 * thresholds are scaled by strength; 'off' or a strength of 0 turns it off.
 */
function steadySettings(hold: string | null, strength: number): SteadySettings | null {
  if (hold === 'off' || strength <= 0) return null;
  return {
    stillAfter: hold === 'follow' ? null : 0.5,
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

function anchorSettings(strength: number): AnchorSettings {
  return {
    settleTime: 1.2,
    settleWindow: 0.35,
    settleRate: 6,
    window: 0.5,
    move: 0.06 * strength,
    turn: 6 * strength,
    moveAfter: 0.6,
    glideRate: 4,
    rampTime: 0.3,
    followRate: numberParam('smooth', 14, 1, 60),
  };
}

/** The smoothing of the AR camera with room tracking (see cameraSteady below); 0 turns it off. */
function cameraSteadySettings(strength: number): CameraSteadySettings | null {
  if (strength <= 0) return null;
  return {
    moveCutoff: 0.4 / strength,
    moveSpeedUp: 5 / strength,
    turnCutoff: 2 / strength,
    turnSpeedUp: 20 / strength,
    speedCutoff: 1,
    jump: 1,
    jumpTurn: 30,
  };
}

/** The room view's numbers (see room below). Distances in room units, about a metre each; times in seconds. */
function roomSettings(): RoomSettings {
  return {
    eyeHeight: numberParam('roomheight', 1.4, 0.5, 3), // ?roomheight=
    floatDistance: 1.2,
    nearShare: 0.9,
    hitMin: 0.4,
    hitMax: 4,
    offWall: 0.03,
    wallPitch: 40, // degrees
    aimPitchMin: -35, // degrees
    aimPitchMax: 25, // degrees
    hitInterval: 0.1,
    hitSpread: 0.06, // share of the screen
    hitAgree: 0.15,
    wallBlend: 0.2,
    wallOn: 2, // samples
    wallOff: 0.4,
    nearestHold: 0.5,
    widthPerDistance: 0.28,
    minWidth: 0.15,
    maxWidth: 1.2,
    minAim: 1.5,
    stillTime: 1.2,
    stillSpeed: 0.08, // room units per second
    stillTurn: 8, // degrees per second
    motionTau: 0.15,
    ghostRate: 8, // per second
    ghostDelay: 0.45,
    ghostPlaced: numberParam('ghost', 0, 0, 1), // ?ghost=
    grabPop: 1.06,
    // While aiming the page follows the phone: sightings averaged over 0.2 s, the shown pose easing at 10 per
    // second, about 0.3 s behind in all.
    anchor: { ...anchorSettings(1), window: 0.2, followRate: 10 },
  };
}

/** The smallest and largest the map can be, in map scale (see mapScale). */
const SCALE_MIN = 0.5;
const SCALE_MAX = 6;

export const config = {
  /**
   * The tracking engine. 'xr8' (the default since 17 Dec 2026): the 8th Wall engine, which tracks the room
   * as well as the CV, so the copy stays put in the room (src/ar/session-xr.ts). 'mindar': the old MindAR
   * view (src/ar/session.ts), which tracks only the CV. ?engine=mindar
   */
  engine: params.get('engine') === 'mindar' ? ('mindar' as const) : ('xr8' as const),

  /** With the 8th Wall engine on a phone: track the room too (needs motion access on iPhone). ?world=0 turns it off. */
  worldTracking: params.get('world') !== '0',

  /**
   * How the copy is held in the room with the 8th Wall engine (src/ar/world-hold.ts). Once found, the CV's
   * place is averaged for 1.2 s while the copy comes out, then fixed; it moves only when its sightings stay
   * 6 % of its width away, or 6 degrees turned, for 0.6 s (the laptop was moved, or the room tracking
   * corrected itself), and then glides there. ?anchor= scales the thresholds.
   */
  anchor: anchorSettings(numberParam('anchor', 1, 0.2, 5)),

  /**
   * With room tracking, the camera the scene is drawn from is smoothed (src/ar/camera-steady.ts), as the
   * engine's estimate of where the phone is wobbles by a millimetre or two every frame and the copy floats
   * close to the phone. James, 18 Dec 2026: "is it possible to make the jitters even less?" While the phone
   * is nearly still the position is averaged hard (0.4 Hz); each CV width per second of movement loosens
   * it by 5 Hz, so real moves are followed. The turn, already clean, is smoothed lightly (2 Hz, plus 20 Hz
   * per radian per second). In a simulation with 1.5 mm of wobble the copy shook about 5 times less while
   * held still. ?camsteady= scales it (2: steadier but trails moves more; 0: off).
   */
  cameraSteady: cameraSteadySettings(numberParam('camsteady', 1, 0, 4)),

  /** With room tracking: the copy fades out if the room is tracked poorly this long while the CV is out of view (ms). */
  poorRoomMs: 2000,

  /**
   * The room view, for a reader without the printed CV (src/ar/room-place.ts; James, 19 Dec 2026). A faint
   * copy of the page sits where the phone points: on a wall 0.4 to 4 m ahead if tracked points show one
   * (3 cm off it), otherwise floating 1.2 m ahead, upright, at the height the phone points (35 degrees
   * below level to 25 above). It is 0.28 times its distance wide, so it looks the same size wherever it
   * goes. It places itself once the phone has been held still (slower than 8 cm/s and 8 degrees/s) for
   * 1.2 s, and never sooner than 1.5 s after it appeared; "Place here" or a tap places it at once. Points are
   * looked up 5 at a time every 0.1 s; two wall samples in a row make a wall, 0.4 s without a point on it
   * makes open space. The room's units come from the phone's starting height, taken as 1.4 m (a reader
   * standing; ?roomheight= changes it). ?ghost= keeps the faint page showing after placing (0 to 1).
   */
  room: roomSettings(),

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
   * How the shown copy deals with a trembling hand (src/ar/steady.ts). James, 17 Dec 2026: the copy came
   * out "very shaky", and then: "Can't you just make it so that it comes out and stay still?" So by default
   * it settles in for half a second after the CV is found, then stays exactly where it is on the screen,
   * whatever the tracker reports, until the CV is next found after being lost. (The map's rest pose keeps
   * following the reader a little longer, 0.6 s, or 1.3 s the first time, so it is worked out against the
   * pose that stays.)
   * ?hold=follow instead holds still through trembling and glides after real moves: once the CV has moved
   * 5 % of its distance across the view (about 3 degrees of a turning phone), 12 % towards or away, turned
   * 4 degrees in its own plane or tilted 20 degrees (MindAR's tilt is very noisy, see steady.ts); ?steady=
   * scales those (2 holds through twice as much). ?hold=off or ?steady=0 goes back to gliding a little
   * every frame at followRate.
   */
  steady: steadySettings(params.get('hold'), numberParam('steady', 1, 0, 4)),

  /** With the hold off (?hold=off): how quickly the shown map catches up, per second. Lower is smoother. ?smooth= */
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

  /**
   * A tap moves at most this far (px) and lasts at most this long (ms); anything else is a drag. In the room
   * view, a press held this long (ms) without moving further picks the copy up to move it.
   */
  tap: { maxMove: 10, maxMs: 300, holdMs: 400 },
};

/** ?debug draws the sheet's outline, the axes and the map's allowed space. */
export const debug = params.has('debug');
