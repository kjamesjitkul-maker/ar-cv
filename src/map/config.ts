// Every tunable number of the 3D map, in one place (Decided: the map has a config file of its own).
//
// Sizes are in map units: 1 = the printed sheet's width (21 cm on A4). Times are in seconds.
// Map space: origin at the centre of the sheet, on the paper; +X towards the sheet's right
// edge, +Y up out of the paper, +Z towards its bottom edge (the reader's side, the map's front).

import type { MapCategory } from '../stage/map-contract';

type Rgb = readonly [number, number, number];
type Rgba = readonly [number, number, number, number];

/** The space the map may use (docs/map-design-brief.md, "Fit"). Checked every frame, through every animation. */
export const SPACE = {
  /** Everything stays within this distance of the vertical line through the sheet's centre, as the map spins. */
  radius: 0.6,
  /** ...and between the paper and this height. */
  top: 0.8,
  /** Bubble edges stay at this height or higher, bob included (Decided). */
  bubbleFloor: 0.15,
  /** Kept free inside those limits. */
  margin: 0.01,
};

/** The photo in the centre (Decided: round, about 0.22 across, a thin glass ring, the label under it). */
export const CENTRE = {
  /** Height of the photo's centre above the paper (Decided: about 0.4, over the QR code). */
  y: 0.4,
  /** Diameter of the photo itself. */
  photo: 0.22,
  /** Width of the glass ring around it. */
  ring: 0.013,
  /** Gap between the ring and the name label under it. */
  labelGap: 0.012,
  /** The name label: font size, pill height, space at its ends, widest text before it shrinks. */
  labelFont: 0.031,
  labelHeight: 0.056,
  labelPad: 0.024,
  labelMaxWidth: 0.3,
};

/**
 * Where the bubbles sit (Decided: on an invisible flattened sphere around the photo, wider than
 * tall, fixed positions calculated once). They go round it in CV order, alternating between two
 * latitudes, so neighbours never sit side by side at the same height: a crown. Node 1 is at the
 * front (+Z); the next ones follow towards the reader's right (+X). Scored against a spiral over
 * many viewing angles: far fewer labels hidden behind other bubbles (see NOTES.md).
 */
export const LAYOUT = {
  /** Height of the sphere's centre: just above the photo's centre, which tips the crown slightly up. */
  centreY: 0.41,
  /** Radius of the sphere across (x and z) and its half-height (y): wider than tall. */
  radius: 0.57,
  halfHeight: 0.3,
  /** The two latitudes, as a height above and below centreY: bubbles at y 0.22 and 0.60, 0.44 out from the axis. */
  tierOffset: 0.19,
};

/** One bubble: a glass pill with a round thumbnail and a label of up to two lines (Decided). */
export const BUBBLE = {
  /** Pill height. */
  height: 0.084,
  /** The thumbnail circle sits this far inside the pill's edge. */
  thumbInset: 0.009,
  /** Space between the thumbnail and the label, and after the label. */
  textGap: 0.014,
  padEnd: 0.028,
  /** Label font size; long labels wrap onto a second line, then shrink down to minFont. */
  font: 0.03,
  minFont: 0.025,
  /** Line spacing of two-line labels, as a multiple of the font size. */
  lineHeight: 1.08,
  /** The widest a line of label text may be. */
  maxTextWidth: 0.21,
};

/** Canvas textures, drawn once at load. */
export const TEXTURE = {
  /**
   * Canvas pixels per map unit. At 40 cm a map unit covers about 360 points of an iPhone screen, so
   * this is about three canvas pixels per point there (one per device pixel), and two at 25 cm.
   */
  pxPerUnit: 1100,
  /** Clear border around each glass shape, for its soft shadow. */
  pad: 0.022,
};

/** A faint tint per category (Decided), mixed into the glass and used for the thumbnail ring and icon. */
export const TINT: Record<MapCategory, Rgb> = {
  work: [118, 168, 255],
  research: [92, 214, 178],
  founder: [255, 182, 72],
  education: [186, 158, 255],
  extra: [255, 141, 168],
};

/**
 * The faked liquid glass. It matches the HTML card's glass (src/styles/app.css): a dark see-through
 * fill with white text, a thin bright edge and a soft shadow. One style for both backgrounds: the
 * fill is dark enough for white text over white paper (about 5:1) and the bright edge outlines it
 * over a dark desk.
 */
export const GLASS = {
  /** The fill's gradient, top and bottom: RGB and alpha. */
  fillTop: [46, 50, 62, 0.62] as Rgba,
  fillBottom: [14, 16, 22, 0.72] as Rgba,
  /** How much of the category tint goes into the fill (faint, so the glass stays the main look). */
  tint: 0.16,
  /** Light through the tinted glass along its bottom edge. */
  tintGlow: 0.22,
  /** The sheen across the top-left, as in the card's highlight. */
  sheen: 0.2,
  /** The bright edge: line width and its alpha at the top, the sides and the bottom. */
  edgeWidth: 0.0022,
  edgeTop: 0.85,
  edgeSide: 0.2,
  edgeBottom: 0.34,
  /** The soft shadow under the glass. */
  shadowAlpha: 0.34,
  shadowBlur: 0.012,
  shadowDrop: 0.004,
  /** Label text and its faint shadow. */
  text: 'rgba(255, 255, 255, 0.97)',
  textShadow: 'rgba(0, 0, 0, 0.45)',
  /** Thumbnail ring width. */
  thumbRing: 0.0026,
};

/** Idle motion, fades and the spring used for focus, hover and browsing. */
export const MOTION = {
  /** Idle spin: one turn in this many seconds (Decided: about 90). Items pass the front in CV order. */
  turnSeconds: 90,
  /** Idle bob of each bubble: height and period (each bubble a little different). */
  bobHeight: 0.006,
  bobSeconds: 4.4,
  /** Soft spring (brief: 200 to 450 ms, springy): natural frequency in rad/s and damping ratio. */
  springOmega: 15,
  springDamping: 0.68,
  /** show(false) and hide(). */
  fadeIn: 0.28,
  fadeOut: 0.34,
  /** The short fades used for everything when the reader asks for reduced motion. */
  reducedFade: 0.2,
  /** The map shrinks this much as it fades out, and grows back as it fades in. */
  fadeShrink: 0.03,
};

/**
 * The first appearance (Decided): the photo first, then the bubbles one by one, then the lines,
 * overlapping so that all of it takes about 0.66 s with 12 nodes (brief: about 0.6 s).
 */
export const GROW = {
  /** The photo rises out of the paper: start height, start scale and duration. */
  photoFromY: 0.09,
  photoFromScale: 0.3,
  photoLength: 0.3,
  /** The bubbles fly out of the photo, one by one, about 40 ms apart (Decided). */
  bubbleStart: 0.06,
  stagger: 0.04,
  /** With many nodes the gap shrinks so the stagger takes at most this long (12 nodes: 36 ms apart). */
  staggerTotal: 0.4,
  bubbleLength: 0.2,
  bubbleFromScale: 0.25,
  /** easeOutBack strength for the scale-in: 1.25 overshoots by about 6 %. */
  overshoot: 1.25,
  /** Each line draws out from the photo once its bubble is on its way. */
  lineDelay: 0.05,
  lineLength: 0.15,
  /** A ring runs out across the paper from under the photo. */
  rippleLength: 0.6,
  rippleRadius: 0.48,
};

/** Tapping a bubble (Decided): it grows and comes towards the camera; the rest shrink and dim. */
export const FOCUS = {
  /** The tapped bubble: scale, and how far it moves towards the camera. */
  scale: 1.45,
  pull: 0.13,
  /** The same for the photo ("About me"). */
  photoScale: 1.22,
  photoPull: 0.08,
  /** Everything else (Decided: about 85 % and 40 %). */
  othersScale: 0.85,
  othersOpacity: 0.4,
  photoOpacity: 0.45,
  linesOpacity: 0.4,
  /** The whole map shrinks a little towards the photo: "zoom out a little". */
  mapScale: 0.94,
  /** The tapped bubble lights up. */
  brighten: 1.18,
};

/** Desktop no-camera view only: the bubble under the mouse lights up slightly. */
export const HOVER = {
  scale: 1.06,
  brighten: 1.3,
};

/** Depth (Decided): bubbles further from the camera than the photo get slightly smaller and dimmer. */
export const DEPTH = {
  /** Scale and opacity of the furthest bubbles. */
  farScale: 0.86,
  farOpacity: 0.52,
  /** How far behind the photo (along the view) a bubble must be for the full effect. */
  range: 0.44,
};

/** The lines from the photo to each bubble (Decided: thin, semi-transparent, white) and the stem. */
export const LINES = {
  opacity: 0.55,
  /** Width on screen in CSS pixels, at the photo and at the bubble. */
  widthPx: 1.5,
  endWidthPx: 1,
  /** The stem: a thread from the paper up to the photo, so the map reads as grown out of the sheet. */
  stem: true,
  stemOpacity: 0.5,
  stemWidthPx: 1.8,
};

/** Soft shapes on the paper: a shadow under each bubble and the photo, and a faint glow on the QR card. */
export const GROUND = {
  /** Kept just above the paper. */
  y: 0.0015,
  /** Shadow darkness under a bubble and under the photo. */
  bubbleShadow: 0.15,
  photoShadow: 0.2,
  /** Shadow size, as a multiple of the bubble's half-width. */
  shadowSize: 1.05,
  /** The glow under the photo: radius, colour (linear RGB) and alpha. */
  glowRadius: 0.32,
  glowColor: [0.62, 0.78, 1] as Rgb,
  glowAlpha: 0.22,
  /** The grow-in ring: colour and alpha. */
  rippleColor: [0.55, 0.72, 1] as Rgb,
  rippleAlpha: 0.6,
};

/** Tap targets (Decided): invisible spheres bigger than the bubbles, at least 44 px on screen. */
export const HIT = {
  /** Smallest radius on screen, in CSS pixels: 48 px across, at any distance. */
  minPixels: 24,
  /** The same in map units, used only if a ray comes without its camera. */
  minRadius: 0.075,
  /** Each sphere encloses its whole glass shape, with this much to spare. */
  spare: 1.06,
  /** A tap right on a bubble's glass picks that bubble, even inside a nearer bubble's sphere (see NOTES.md). */
  preferGlass: true,
};

/** The no-camera view waits this long (ms) for the photo and thumbnails before showing the map. AR does not wait. */
export const PREVIEW_IMAGE_WAIT_MS = 400;
