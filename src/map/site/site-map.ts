// The website view (James, 19 Dec 2026): "instead of scanning the CV and it would show the digitalized
// version of the CV, I want to show basically the website version of it, so reader can click into each
// project and they would see the example of it." And: "make it big ... with the CV as a smaller underlay
// underneath." Then (20 Dec 2026): "make it so that it's bigger and then it's on a horizontal side. Then
// when I tap, the top, right, and left screen appear ... not at the same time ... It still be like 3 or 4
// screens. Then if user tap more, it would then replace the oldest screen ... user can also long press and
// drag the screen around ... on the top left corner of each screen, I want to have the X symbol so they
// can close it." Then: "make the default screen even bigger, maybe like 200% bigger ... so user can see way
// more down ... don't have to scroll a lot ... but extend it." And (21 Dec 2026): "increase the size of the
// website that's being shown ... it's a bit too small. Make it maybe 150% or 200% bigger."
//
// The reader points the phone at the CV. A light sweeps down the page, a copy of it peels off, grows and
// turns into James's website: a big, wide floating browser window above the CV, which stays on the paper
// as a glowing underlay. The website scrolls under a finger, and its links work: the menu jumps to a
// section, a project card opens that project. Each project opens in its own window, which slides out from
// behind the website: the first above it, the next to its right, the next to its left, each tipped
// towards the reader, so they move the phone to read it. A fourth project takes the place of the oldest
// window. Each project window has an X in its top-left corner, its screenshots (tap a thumbnail to change
// the big one), its links and Previous/Next. A long press on any window picks it up to move it.
//
// Spaces: root is in map space (map-contract.ts); the app places and sizes it. `stage` is the website
// window's frame, in panel units: the window is 1 wide and `aspect` tall, centred, +z towards the reader.
// The project windows hang from `pan` inside it, which turns everything round the reader's eye in the
// no-camera view, where there is no phone to turn.

import * as THREE from 'three';
import type { MapContext, MapFrame, MapModule } from '../../stage/map-contract';
import { loadPage, PAGE_ASPECT } from '../cv/assets';
import { clamp01, easeOutBack, lerp, progress, smoothstep, Spring } from '../motion';
import { loadPicture, PAGE, PROJECTS, SITE_HOST, type Link } from './data';
import { Panel, type Zone } from './panel';

const deg = THREE.MathUtils.degToRad;

/**
 * The website window, in the page's CSS px: a browser strip, then the page in view under its own top bar.
 * As wide as a computer's, and twice as tall as its screen (720 until 20 Dec 2026: James asked for it twice
 * as big, showing more of the page so there is less to scroll), so it is a little taller than wide. The
 * no-camera view on a screen wider than tall (a computer) keeps the computer's shape (`wideView`), so the
 * window can fill the screen. `margin`: the share of the page's width that is empty on each side.
 */
const SITE = { chrome: 46, view: 1440, wideView: 720, radius: 18, margin: 0.07 };
/**
 * A project window: its width in panel units (the website is 1 wide; it has the website's shape, or is
 * shorter when its page is), the gap to the website, how far a side window turns in and the top one tips
 * down, and its strip with the X (CSS px).
 */
const DETAIL = { width: 0.8, gap: 0.04, turn: deg(30), tilt: deg(24), radius: 18, chrome: 64 };
/** Where project windows go, in the order they fill (James: "the top, right, and left screen"). */
const PLACES = ['top', 'right', 'left'] as const;
type Place = (typeof PLACES)[number];
/** The X on a project window's strip: its circle (centre and radius) and the box a tap lights up, in CSS px. */
const CLOSE = { x: 36, r: 19, box: [12, 8, 48, 48] as [number, number, number, number] };
/** The paper colour of the site (--paper), shown while a picture loads. */
const PAPER = new THREE.Color('#f6f5f2');

/** The first show, in seconds: the light sweeps down the CV, the copy rises and turns into the website. */
const SWEEP = { start: 0.1, length: 0.6 };
const RISE = { start: 0.4, length: 1.5 };
const SWAP = { start: 0.85, length: 0.6 };
const GLOW = { start: 0.5, length: 0.8 };
/** Fading in when the CV is found again, and out when it is lost, in seconds. */
const FADE_IN = 0.35;
const FADE_OUT = 0.3;
/** As in the 3D CV: the rest pose follows the reader at first (the first tracked pose is rough). */
const SETTLE_RATE = 6;
const SETTLE_AGAIN = 0.6;
const MIN_RISE = 0.3;
const FLOOR = 0.03;
const SNAP_UP = Math.cos(deg(35));
/**
 * Where the website comes to rest, from where the reader is when the CV is found (or placed): this share of
 * the way from the CV to the phone; `size` times as big as a window this many times the view's width wide,
 * but no taller than this share of the view's height, kept between these many sheet widths (without
 * `size`, on a phone held upright the window would run just past both sides: only the site's empty margins
 * would fall outside). `size` 2 since 21 Dec 2026 (James: "a bit too small ... 150% or 200% bigger"), so the
 * text is twice as big and the window runs well past the view: the reader moves the phone round it, as
 * round a big screen. Its top edge is this share of the view's height above the line to the CV's centre,
 * and when it is wider than the view, the left edge of its text this share of the view's width in from the
 * view's left, so the reader starts at its top left, as on a page (the CV underneath shows when they look
 * below the window).
 */
const PLACE = { lift: 0.34, widthOfView: 1.1, heightOfView: 0.8, min: 1.1, max: 5, size: 2, top: 0.41, edge: 0.04 };
/**
 * The no-camera view: the reader's side, how far out the website comes, its width and the height of its
 * bottom edge above the paper (map units), and the framing (MapModule.view): the box that fits on screen
 * is this share of the website's width wide (so the window fills an upright phone, its empty margins just
 * past the sides), and from this far above the window's top edge down to this far below its bottom edge,
 * where the CV shows (on a tall phone the room to spare shows there too). The sphere for pinching in has
 * this share of the website's width as its radius.
 */
const PREVIEW = {
  reader: new THREE.Vector3(0, 0.55, 0.835).normalize(),
  lift: 0.3,
  width: 1.3,
  above: 0.24,
  fit: 0.92,
  top: 0.2,
  below: 0.3,
  radius: 0.46,
};
/** The no-camera view on a screen wider than tall, where the window is wide: little room above and below it, so it fills the screen. */
const PREVIEW_WIDE = { top: 0.06, below: 0.14 };
/** The hint shown while the newest project window is off screen. */
const HINT = { width: 0.78, widthOfHeight: 0.4, down: 0.36, delay: 0.7 };
const HINT_TEXT = {
  right: 'Move your phone right to see the project  →',
  left: '←  Move your phone left to see the project',
  up: '↑  Move your phone up to see the project',
  down: '↓  Move your phone down to see the project',
};
type HintSide = keyof typeof HINT_TEXT;
/** The page lying on the paper: how far above it (sheet widths) and how bright its glow. */
const UNDERLAY = { lift: 0.002, glow: 0.55, margin: 0.09 };
/** A window held by a long press grows by this much. */
const POP = 0.04;

/** The page's axes as it lies on the paper, in map space: +x to its right edge, its top towards −Z, its front up. */
const ON_PAGE = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

const UNDERLAY_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const UNDERLAY_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uOpacity;
  uniform float uScan;
  varying vec2 vUv;
  void main() {
    vec3 colour = texture2D(uMap, vUv).rgb;
    float sweep = uScan < -0.5 ? 0.0 : exp(-pow((vUv.y - uScan) * 40.0, 2.0));
    colour = mix(colour, vec3(1.0, 0.93, 0.8), 0.65 * sweep);
    gl_FragColor = vec4(colour, uOpacity);
  }
`;
/** A soft warm glow round the page, and a thin bright line on its edge: "this page is live". */
const HALO_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  uniform vec2 uHalf;
  uniform vec2 uSize;
  varying vec2 vUv;
  void main() {
    vec2 p = (vUv - 0.5) * uSize;
    vec2 q = abs(p) - uHalf;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float glow = d > 0.0 ? exp(-d * 26.0) * 0.55 : 0.0;
    float line = exp(-pow(d * 260.0, 2.0));
    float a = (glow + line) * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vec3(1.0, 0.82, 0.58) * a, a);
  }
`;
/** The light between the CV and the website: brightest at the paper, gone by the window. */
const BEAM_VERTEX = /* glsl */ `
  attribute float aT;
  varying float vT;
  void main() {
    vT = aT;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const BEAM_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying float vT;
  void main() {
    float a = pow(1.0 - vT, 1.6) * uOpacity;
    gl_FragColor = vec4(vec3(1.0, 0.86, 0.66) * a, a);
  }
`;

/** One project window. */
interface Slot {
  id: string;
  panel: Panel;
  chrome: THREE.CanvasTexture;
  place: Place;
  /** Where it sits when open, in pan space: its place, or where the reader moved it. */
  home: THREE.Vector3;
  homeTurn: THREE.Quaternion;
  /** Where it waits before it opens and goes back to when closed: behind the website, a little towards home. */
  tuck: THREE.Vector3;
  tuckTurn: THREE.Quaternion;
  /** Where the no-camera view turns to: home when it opened or was last tapped open again. */
  look: THREE.Vector3;
  /** 0 tucked behind the website, 1 out at its place. */
  open: Spring;
  /** Opening waits for the window it replaces to start moving out. */
  startAt: number;
  openedAt: number;
  closing: boolean;
  /** When it started moving out to make room for another, or -1. */
  leftAt: number;
  /** 1 while a long press holds it. */
  pop: Spring;
  /** When its project was tapped again while it was open (a short bounce), or -10. */
  pulseAt: number;
}

interface Picked {
  id: string;
  panel: Panel;
  link: Link;
  zone: Zone;
}

/** A window picked up by a long press: the point held, in the window's own units, and its distance from the eye. */
interface Carried {
  panel: Panel;
  slot: Slot | null;
  grab: THREE.Vector3;
  distance: number;
}

const FONT = '"Geist Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function stripCanvas(width: number, height: number): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D | null } {
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const g = canvas.getContext('2d');
  if (g) {
    g.scale(scale, scale);
    g.fillStyle = '#25221f';
    g.fillRect(0, 0, width, height);
  }
  return { canvas, g };
}

function stripTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The website window's strip: three dots, and the address with a padlock. */
function siteChrome(): THREE.CanvasTexture {
  const { canvas, g } = stripCanvas(PAGE.width, SITE.chrome);
  if (g) {
    ['#ff6159', '#ffbd2e', '#28c941'].forEach((colour, i) => {
      g.fillStyle = colour;
      g.beginPath();
      g.arc(24 + i * 20, SITE.chrome / 2, 6, 0, Math.PI * 2);
      g.fill();
    });
    const pill = { x: 160, y: 9, w: PAGE.width - 320, h: SITE.chrome - 18 };
    g.fillStyle = 'rgba(255, 255, 255, 0.09)';
    g.beginPath();
    g.roundRect(pill.x, pill.y, pill.w, pill.h, pill.h / 2);
    g.fill();
    g.font = `500 15px ${FONT}`;
    const textWidth = g.measureText(SITE_HOST).width;
    const startX = PAGE.width / 2 - (textWidth + 20) / 2;
    g.strokeStyle = 'rgba(236, 231, 223, 0.75)';
    g.fillStyle = 'rgba(236, 231, 223, 0.75)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.arc(startX + 5, SITE.chrome / 2 - 2, 3.4, Math.PI, 0);
    g.stroke();
    g.fillRect(startX, SITE.chrome / 2 - 2, 10, 8);
    g.fillStyle = '#ece7df';
    g.textBaseline = 'middle';
    g.fillText(SITE_HOST, startX + 20, SITE.chrome / 2 + 1);
  }
  return stripTexture(canvas);
}

/** A project window's strip: the X in the top-left corner, and the project's name. */
function projectChrome(width: number, title: string): THREE.CanvasTexture {
  const h = DETAIL.chrome;
  const { canvas, g } = stripCanvas(width, h);
  if (g) {
    g.fillStyle = 'rgba(255, 255, 255, 0.16)';
    g.beginPath();
    g.arc(CLOSE.x, h / 2, CLOSE.r, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#f4f0ea';
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    const a = 6.5;
    g.beginPath();
    g.moveTo(CLOSE.x - a, h / 2 - a);
    g.lineTo(CLOSE.x + a, h / 2 + a);
    g.moveTo(CLOSE.x + a, h / 2 - a);
    g.lineTo(CLOSE.x - a, h / 2 + a);
    g.stroke();
    const pill = { x: 96, y: 13, w: width - 192, h: h - 26 };
    g.fillStyle = 'rgba(255, 255, 255, 0.09)';
    g.beginPath();
    g.roundRect(pill.x, pill.y, pill.w, pill.h, pill.h / 2);
    g.fill();
    g.font = `600 18px ${FONT}`;
    g.fillStyle = '#ece7df';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(title, width / 2, h / 2 + 1, pill.w - 40);
  }
  return stripTexture(canvas);
}

function hintTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 120;
  const g = canvas.getContext('2d');
  if (g) {
    g.font = `600 42px ${FONT}`;
    const width = Math.min(canvas.width - 8, g.measureText(text).width + 84);
    const x = (canvas.width - width) / 2;
    g.fillStyle = 'rgba(12, 14, 19, 0.74)';
    g.beginPath();
    g.roundRect(x, 10, width, 100, 50);
    g.fill();
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, canvas.width / 2, 62);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

class SiteMap implements MapModule {
  readonly root = new THREE.Group();
  readonly view?: MapModule['view'];

  private readonly renderer: THREE.WebGLRenderer;
  private readonly mode: 'ar' | 'preview';
  private readonly reduced: boolean;
  private readonly page: THREE.Texture;
  private readonly chrome: THREE.CanvasTexture;
  private readonly stage = new THREE.Group();
  private readonly pan = new THREE.Group();
  private readonly site: Panel;
  private readonly aspect: number;
  private readonly morph: THREE.Mesh;
  private readonly morphMaterial: THREE.ShaderMaterial;
  private readonly underlay: THREE.Mesh;
  private readonly underlayMaterial: THREE.ShaderMaterial;
  private readonly halo: THREE.Mesh;
  private readonly haloMaterial: THREE.ShaderMaterial;
  private readonly beam: THREE.Mesh;
  private readonly beamMaterial: THREE.ShaderMaterial;
  private readonly beamPositions: THREE.BufferAttribute;
  private readonly hint: THREE.Mesh;
  private readonly hintMaterial: THREE.MeshBasicMaterial;
  private readonly hintTextures: Partial<Record<HintSide, THREE.CanvasTexture>> = {};
  private readonly slots: Slot[] = [];

  private shown = false;
  private fade = 0;
  private playing = false;
  private shownAt = 0;
  private restFresh = false;
  private settleUntil = -1;
  private warmed = false;
  private time = 0;
  private camera: THREE.Camera | null = null;
  private scrolling: Panel | null = null;
  private picked: Picked | null = null;
  private hovered: Picked | null = null;
  private carried: Carried | null = null;
  /** The newest project window, or the one last tapped open again: the hint and the no-camera view follow it. */
  private focused: Slot | null = null;
  private readonly panAmount = new Spring(0);
  /** Where the no-camera view turns to, kept while it turns back after the window closed. */
  private readonly panLook = new THREE.Vector3();
  private readonly sitePop = new Spring(0);
  private readonly hintFade = new Spring(0);
  private hintSide: HintSide = 'right';

  /** The rest pose: orientation in map space, centre in sheet widths from the page's centre, width in map units. */
  private readonly restQuaternion = new THREE.Quaternion().copy(ON_PAGE);
  private readonly restCentre = new THREE.Vector3();
  private restWidth = 1;

  // Scratch objects, so a frame allocates nothing
  private readonly basis = new THREE.Matrix4();
  private readonly toMap = new THREE.Matrix4();
  private readonly inverse = new THREE.Matrix4();
  private readonly hintMatrix = new THREE.Matrix4();
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly v3 = new THREE.Vector3();
  private readonly v4 = new THREE.Vector3();
  private readonly v5 = new THREE.Vector3();
  private readonly q1 = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly q3 = new THREE.Quaternion();
  private readonly s1 = new THREE.Vector3();
  private readonly p2 = new THREE.Vector2();
  private readonly axisX = new THREE.Vector3(1, 0, 0);
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private readonly identity = new THREE.Quaternion();

  constructor(context: MapContext, page: THREE.Texture) {
    this.renderer = context.renderer;
    this.mode = context.mode;
    this.reduced = context.reducedMotion;
    this.page = page;
    page.anisotropy = Math.max(page.anisotropy, context.renderer.capabilities.getMaxAnisotropy());
    this.chrome = siteChrome();

    // The website window: tall, or wide in the no-camera view on a screen wider than tall.
    const wide = this.mode === 'preview' && window.innerWidth > window.innerHeight;
    this.site = new Panel({
      part: PAGE,
      windowHeight: SITE.chrome + (wide ? SITE.wideView : SITE.view),
      chrome: SITE.chrome,
      chromeTexture: this.chrome,
      barOverlaps: true,
      radius: SITE.radius,
      paper: PAPER,
    });
    this.aspect = this.site.aspect;
    this.pan.add(this.site.group);
    this.stage.add(this.pan);

    // The copy of the CV that rises and turns into the website: it spans the window and fades out over it.
    this.morphMaterial = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: page }, uOpacity: { value: 0 }, uScan: { value: -1 } },
      vertexShader: UNDERLAY_VERTEX,
      fragmentShader: UNDERLAY_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.morph = new THREE.Mesh(new THREE.PlaneGeometry(1, this.aspect), this.morphMaterial);
    this.morph.renderOrder = 9;
    this.morph.position.z = 0.004; // just in front of the window's own layers
    this.pan.add(this.morph);

    // The CV itself, lying on the paper under everything, with a glow round it.
    this.underlayMaterial = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: page }, uOpacity: { value: 0 }, uScan: { value: -1 } },
      vertexShader: UNDERLAY_VERTEX,
      fragmentShader: UNDERLAY_FRAGMENT,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.underlay = new THREE.Mesh(new THREE.PlaneGeometry(1, PAGE_ASPECT), this.underlayMaterial);
    this.underlay.quaternion.copy(ON_PAGE);
    this.underlay.renderOrder = -3;
    const m = UNDERLAY.margin;
    this.haloMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uOpacity: { value: 0 },
        uHalf: { value: new THREE.Vector2(0.5, PAGE_ASPECT / 2) },
        uSize: { value: new THREE.Vector2(1 + 2 * m, PAGE_ASPECT + 2 * m) },
      },
      vertexShader: UNDERLAY_VERTEX,
      fragmentShader: HALO_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      side: THREE.DoubleSide,
    });
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(1 + 2 * m, PAGE_ASPECT + 2 * m), this.haloMaterial);
    this.halo.renderOrder = -2;
    this.underlay.add(this.halo);
    this.halo.position.z = 0.0005;

    // The light from the CV up to the website: four sides joining the page's corners to the window's.
    const beamGeometry = new THREE.BufferGeometry();
    this.beamPositions = new THREE.BufferAttribute(new Float32Array(16 * 3), 3);
    this.beamPositions.setUsage(THREE.DynamicDrawUsage);
    beamGeometry.setAttribute('position', this.beamPositions);
    beamGeometry.setAttribute('aT', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1]), 1));
    const index: number[] = [];
    for (let side = 0; side < 4; side++) {
      const o = side * 4;
      index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    }
    beamGeometry.setIndex(index);
    this.beamMaterial = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 0 } },
      vertexShader: BEAM_VERTEX,
      fragmentShader: BEAM_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(beamGeometry, this.beamMaterial);
    this.beam.frustumCulled = false; // its corners move every frame
    this.beam.renderOrder = -1;

    // The hint that points to a project window the phone is not aimed at.
    this.hintMaterial = new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, opacity: 0 });
    this.hint = new THREE.Mesh(new THREE.PlaneGeometry(1, 120 / 1024), this.hintMaterial);
    this.hint.renderOrder = 20;
    this.hint.visible = false;

    this.root.add(this.underlay, this.beam, this.stage, this.hint);
    this.stage.visible = false;
    this.underlay.visible = false;

    if (this.mode === 'preview') {
      this.orient(this.v1.copy(PREVIEW.reader), this.v2.set(0, 0, -1), this.restQuaternion);
      const up = this.v3.set(0, 1, 0).applyQuaternion(this.restQuaternion);
      const height = PREVIEW.width * this.aspect;
      this.restWidth = PREVIEW.width;
      // In the no-camera view the centre is kept in map units (the sizer is fixed): see stagePose().
      this.restCentre.copy(PREVIEW.reader).multiplyScalar(PREVIEW.lift).addScaledVector(up, PREVIEW.above + height / 2);
      // The box from just above the window to the CV below it, centred on the view's turning point.
      const room = wide ? PREVIEW_WIDE : PREVIEW;
      const boxHeight = room.top + height + room.below;
      const target = this.v4.copy(this.restCentre).addScaledVector(up, height / 2 + room.top - boxHeight / 2);
      this.view = {
        target: [target.x, target.y, target.z],
        radius: PREVIEW.radius * PREVIEW.width,
        box: [PREVIEW.fit * PREVIEW.width, boxHeight],
      };
    }
  }

  get holding(): boolean {
    return false;
  }

  show(first: boolean): void {
    this.shown = true;
    if (first) {
      this.playing = true;
      this.shownAt = this.time;
      this.fade = 0;
      this.restFresh = true;
      this.settleUntil = this.time + RISE.start + 0.6 * RISE.length;
    } else if (this.fade < 0.05 && !this.inFirstShow()) {
      this.restFresh = true;
      this.settleUntil = this.time + SETTLE_AGAIN;
    }
  }

  hide(): void {
    this.shown = false;
  }

  pick(raycaster: THREE.Raycaster): string | null {
    this.picked = this.pickPanel(raycaster, true);
    return this.picked ? `${this.picked.id}|${this.picked.link.go}` : null;
  }

  /** id: "<window>|<link>", the window being "site" or a project's id, as pick() gives it. */
  tap(id: string): boolean {
    const split = id.indexOf('|');
    const key = id.slice(0, split);
    const go = id.slice(split + 1);
    const panel = key === 'site' ? this.site : this.liveSlot(key)?.panel;
    if (!panel) return true;
    const picked = this.picked && this.picked.panel === panel && this.picked.link.go === go ? this.picked : null;
    if (picked) panel.flash(picked.link, picked.zone);
    if (go.startsWith('p:')) this.openProject(go.slice(2));
    else if (go.startsWith('y:')) this.site.scrollTo(Number(go.slice(2)));
    else if (go === 'x') this.closeSlot(this.liveSlot(key));
    else if (go.startsWith('thumb:')) panel.showScreenshot(Number(go.slice(6)));
    else if (go.startsWith('url:')) window.open(go.slice(4), '_blank', 'noopener');
    return true; // the website is the content: the app opens no cards
  }

  /** null: every project window closes (the room view's "Move" calls it before folding the copy away). */
  focus(id: string | null): void {
    if (id === null) for (const slot of this.liveSlots()) this.closeSlot(slot);
  }

  hover(id: string | null): void {
    const picked = id && this.picked && `${this.picked.id}|${this.picked.link.go}` === id ? this.picked : null;
    if (this.hovered && this.hovered.panel !== picked?.panel) this.hovered.panel.hover(null);
    this.hovered = picked;
    if (picked) picked.panel.hover(picked.link, picked.zone);
  }

  /** A finger or the mouse starts dragging here: the window under it is the one that scrolls. */
  press(raycaster: THREE.Raycaster): boolean {
    const hit = this.pickPanel(raycaster, false);
    this.scrolling = hit?.panel ?? null;
    return this.scrolling !== null;
  }

  drag(_dx: number, dy: number, done: boolean): void {
    const panel = this.scrolling ?? this.site;
    if (done) {
      panel.release();
      this.scrolling = null;
      return;
    }
    if (!this.camera || this.fade < 0.3 || this.carried) return;
    panel.dragBy((dy / panel.screenShare(this.camera)) * panel.height);
  }

  /** A long press on a window picks it up; carry() then moves it with the finger, drop() lets go. */
  lift(raycaster: THREE.Raycaster): boolean {
    const hit = this.pickPanel(raycaster, false);
    if (!hit) return false;
    const distance = hit.panel.hitPoint(raycaster, this.p2);
    if (distance < 0) return false;
    const point = new THREE.Vector3().copy(raycaster.ray.direction).multiplyScalar(distance).add(raycaster.ray.origin);
    hit.panel.group.updateWorldMatrix(true, false);
    this.carried = {
      panel: hit.panel,
      slot: this.slots.find((slot) => slot.panel === hit.panel) ?? null,
      grab: hit.panel.group.worldToLocal(point),
      distance,
    };
    if (this.scrolling === hit.panel) {
      hit.panel.release();
      this.scrolling = null;
    }
    return true;
  }

  /**
   * The held window follows the ray through the finger: the point held stays under it, as far from the eye
   * as when it was picked up, and the window turns to face the reader, upright.
   */
  carry(raycaster: THREE.Raycaster): void {
    const carried = this.carried;
    const parent = carried?.panel.group.parent;
    if (!carried || !parent) return;
    const { origin, direction } = raycaster.ray;
    const point = this.v1.copy(direction).multiplyScalar(carried.distance).add(origin);
    const facing = this.v2.copy(origin).sub(point).normalize();
    this.stage.getWorldQuaternion(this.q1);
    const up = this.v3.set(0, 1, 0).applyQuaternion(this.q1);
    up.addScaledVector(facing, -up.dot(facing));
    if (up.lengthSq() < 1e-6) up.set(0, 0, -1).applyQuaternion(this.q1).addScaledVector(facing, -up.dot(facing));
    up.normalize();
    const right = this.v4.crossVectors(up, facing).normalize();
    up.crossVectors(facing, right);
    this.basis.makeBasis(right, up, facing);
    const turn = this.q2.setFromRotationMatrix(this.basis);
    carried.panel.group.getWorldScale(this.s1);
    const offset = this.v5.copy(carried.grab).multiply(this.s1).applyQuaternion(turn);
    parent.updateWorldMatrix(true, false);
    const centre = parent.worldToLocal(point.sub(offset));
    const localTurn = parent.getWorldQuaternion(this.q3).invert().multiply(turn);
    if (carried.slot) {
      carried.slot.home.copy(centre);
      carried.slot.homeTurn.copy(localTurn);
    } else {
      carried.panel.group.position.copy(centre);
      carried.panel.group.quaternion.copy(localTurn);
    }
  }

  drop(): void {
    this.carried = null;
  }

  grab(raycaster: THREE.Raycaster): boolean {
    if (this.fade < 0.3) return false;
    return this.site.hitPoint(raycaster, this.p2) >= 0 || raycaster.intersectObject(this.underlay, false).length > 0;
  }

  reaim(): void {
    if (this.mode === 'preview') return;
    this.settleUntil = Math.max(this.settleUntil, this.time + SETTLE_AGAIN);
  }

  update(frame: MapFrame): void {
    const { dt, camera, scale } = frame;
    this.time = frame.time;
    this.camera = camera;
    if (!this.warmed) this.warmUp(camera);

    const rate = dt / (this.shown ? FADE_IN : FADE_OUT);
    this.fade = this.shown ? Math.min(1, this.fade + rate) : Math.max(0, this.fade - rate);
    if (this.restFresh || this.time < this.settleUntil) {
      this.placeRest(camera, scale, this.restFresh ? 1 : 1 - Math.exp(-SETTLE_RATE * dt));
      this.restFresh = false;
    }

    const t = this.time - this.shownAt;
    const motion = this.playing && !this.reduced;
    const rise = motion ? easeOutBack(progress(t, RISE.start, RISE.length), 0.7) : 1;
    const swap = motion ? smoothstep(0, 1, progress(t, SWAP.start, SWAP.length)) : 1;
    const sweep = motion && t < SWEEP.start + SWEEP.length ? 1.04 - 1.08 * progress(t, SWEEP.start, SWEEP.length) : -1;
    const glow = motion ? smoothstep(0, 1, progress(t, GLOW.start, GLOW.length)) : 1;
    const settled = clamp01(progress(t, RISE.start + 0.8 * RISE.length, 0.4));

    // The website window: from lying on the page as its copy to its rest pose.
    this.stagePose(scale, rise);
    this.stage.visible = this.fade > 0 && this.playing;
    camera.updateMatrixWorld();

    if (this.mode === 'preview') this.turnToFocus(camera, dt);

    const pop = this.sitePop.step(this.carried && !this.carried.slot ? 1 : 0, dt, 14, 1);
    this.site.group.scale.setScalar(1 + POP * pop);
    this.site.setOpacity(this.fade * swap);
    this.site.update(dt, this.time);
    this.morphMaterial.uniforms.uOpacity.value = this.fade * (1 - swap);
    this.morph.visible = this.morphMaterial.uniforms.uOpacity.value > 0.002;

    this.updateSlots(dt);

    // The CV on the paper, and its glow.
    const underlayScale = 1 / scale;
    this.underlay.scale.setScalar(underlayScale);
    this.underlay.position.set(0, UNDERLAY.lift / scale, 0);
    this.underlay.visible = this.fade > 0;
    this.underlayMaterial.uniforms.uOpacity.value = this.fade * lerp(1, 0.9, settled);
    this.underlayMaterial.uniforms.uScan.value = sweep;
    this.haloMaterial.uniforms.uOpacity.value = this.fade * glow * UNDERLAY.glow;

    this.updateBeam(this.fade * swap * 0.16);
    this.updateHint(camera, dt);
  }

  dispose(): void {
    for (const slot of this.slots) {
      slot.panel.dispose();
      slot.chrome.dispose();
    }
    this.slots.length = 0;
    this.site.dispose();
    this.root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
    this.chrome.dispose();
    for (const texture of Object.values(this.hintTextures)) texture?.dispose();
    this.page.dispose(); // frees this renderer's copy; the next view uploads its own
    this.root.removeFromParent();
  }

  // --- project windows ---

  /** The windows that are open or opening: not closing, not moving out for a newer one. */
  private liveSlots(): Slot[] {
    return this.slots.filter((slot) => !slot.closing && slot.leftAt < 0);
  }

  private liveSlot(id: string): Slot | undefined {
    return this.slots.find((slot) => slot.id === id && !slot.closing && slot.leftAt < 0);
  }

  /**
   * Opens a project in its own window: in the first free place (top, right, left) beside the website, where
   * it is now, or in the place of the oldest window, which moves out. A project already open bounces
   * instead, and the view turns to it.
   */
  private openProject(id: string): void {
    const project = PROJECTS[id];
    if (!project) return;
    const live = this.liveSlots();
    const already = live.find((slot) => slot.id === id);
    if (already) {
      already.pulseAt = this.time;
      already.look.copy(already.home);
      this.focused = already;
      return;
    }
    // The website's shape, or shorter when the project's page is, so no empty paper shows under it.
    const windowHeight = Math.min(this.aspect * project.width, DETAIL.chrome + project.height);
    const tall = windowHeight / project.width;
    const taken = new Set(live.map((slot) => slot.place));
    const free = PLACES.find((place) => !taken.has(place));
    const home = new THREE.Vector3();
    const homeTurn = new THREE.Quaternion();
    let place: Place;
    let delay = 0;
    const sitePosition = this.site.group.position;
    const siteTurn = this.site.group.quaternion;
    if (free) {
      place = free;
      this.placePose(place, tall, home, homeTurn);
      home.applyQuaternion(siteTurn).add(sitePosition);
      homeTurn.premultiply(siteTurn);
    } else {
      const oldest = live.reduce((a, b) => (a.openedAt <= b.openedAt ? a : b));
      oldest.leftAt = this.time;
      place = oldest.place;
      home.copy(oldest.home);
      homeTurn.copy(oldest.homeTurn);
      // Above the website a window of another height keeps the old one's bottom edge, near the website's top.
      if (place === 'top') home.addScaledVector(this.v1.set(0, 1, 0).applyQuaternion(homeTurn), (DETAIL.width * (tall - oldest.panel.aspect)) / 2);
      delay = 0.14;
    }
    const local = this.v1.copy(home).sub(sitePosition).applyQuaternion(this.q1.copy(siteTurn).invert());
    const tuck = new THREE.Vector3(local.x * 0.3, local.y * 0.3, -0.1).applyQuaternion(siteTurn).add(sitePosition);
    const chrome = projectChrome(project.width, project.title);
    const panel = new Panel({
      part: project,
      windowHeight,
      chrome: DETAIL.chrome,
      chromeTexture: chrome,
      chromeLinks: [{ r: CLOSE.box, go: 'x' }],
      barOverlaps: false,
      radius: DETAIL.radius,
      paper: PAPER,
    });
    panel.setOpacity(0);
    this.pan.add(panel.group);
    const slot: Slot = {
      id,
      panel,
      chrome,
      place,
      home,
      homeTurn,
      tuck,
      tuckTurn: siteTurn.clone(),
      look: home.clone(),
      open: new Spring(0),
      startAt: this.time + delay,
      openedAt: this.time,
      closing: false,
      leftAt: -1,
      pop: new Spring(0),
      pulseAt: -10,
    };
    this.slots.push(slot);
    this.focused = slot;
  }

  private closeSlot(slot: Slot | undefined): void {
    if (!slot) return;
    slot.closing = true;
    if (this.carried?.slot === slot) this.carried = null;
    if (this.focused === slot) {
      const live = this.liveSlots();
      this.focused = live.length ? live.reduce((a, b) => (a.openedAt >= b.openedAt ? a : b)) : null;
    }
  }

  /** A place beside the website (panel units) for a window `tall` times its width tall: its edge near the website's, tipped so its far edge comes towards the reader. */
  private placePose(place: Place, tall: number, position: THREE.Vector3, turn: THREE.Quaternion): void {
    const w = DETAIL.width;
    const h = DETAIL.width * tall;
    if (place === 'top') {
      position.set(0, this.aspect / 2 + DETAIL.gap + (h / 2) * Math.cos(DETAIL.tilt), (h / 2) * Math.sin(DETAIL.tilt));
      turn.setFromAxisAngle(this.axisX, DETAIL.tilt);
    } else {
      const side = place === 'right' ? 1 : -1;
      position.set(side * (0.5 + DETAIL.gap + (w / 2) * Math.cos(DETAIL.turn)), 0, (w / 2) * Math.sin(DETAIL.turn));
      turn.setFromAxisAngle(this.axisY, -side * DETAIL.turn);
    }
  }

  private updateSlots(dt: number): void {
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const slot = this.slots[i];
      const leaving = slot.leftAt >= 0 ? clamp01((this.time - slot.leftAt) / 0.5) : 0;
      // A window waits behind the website until its first pictures are in, so it never slides out blank.
      const ready = slot.panel.ready || this.time - slot.startAt > 2.5;
      const want = slot.closing || this.time < slot.startAt || !ready ? 0 : 1;
      const p = this.reduced ? slot.open.step(want, dt, 14, 1) : slot.open.step(want, dt, 7.5, 0.72);
      const out = leaving * leaving * (3 - 2 * leaving);
      const group = slot.panel.group;
      // From tucked behind the website (a little towards its place) out to its place.
      group.position.copy(slot.tuck).lerp(slot.home, p);
      // Moving out for a newer window: further out, back and away.
      const away = this.v1.copy(slot.home).sub(slot.tuck);
      if (away.lengthSq() < 1e-6) away.set(0, 1, 0);
      group.position.addScaledVector(away.normalize(), 0.45 * out);
      group.position.addScaledVector(this.v2.set(0, 0, -1).applyQuaternion(slot.tuckTurn), 0.25 * out);
      group.quaternion.slerpQuaternions(slot.tuckTurn, slot.homeTurn, clamp01(p));
      const pop = slot.pop.step(this.carried?.slot === slot ? 1 : 0, dt, 14, 1);
      const since = this.time - slot.pulseAt;
      const pulse = since < 0.45 && !this.reduced ? Math.sin((Math.PI * since) / 0.45) : 0;
      const grow = this.reduced ? 1 : lerp(0.88, 1, clamp01(p));
      group.scale.setScalar(DETAIL.width * grow * (1 - 0.12 * out) * (1 + POP * pop + 0.05 * pulse));
      slot.panel.setOpacity(this.fade * smoothstep(0.05, 0.4, p) * (1 - out));
      slot.panel.update(dt, this.time);
      const gone = (slot.closing && p < 0.03) || leaving >= 1;
      if (gone) {
        slot.panel.dispose();
        slot.chrome.dispose();
        this.slots.splice(i, 1);
        if (this.scrolling === slot.panel) this.scrolling = null;
        if (this.hovered?.panel === slot.panel) this.hovered = null;
        if (this.picked?.panel === slot.panel) this.picked = null;
        if (this.carried?.slot === slot) this.carried = null;
        if (this.focused === slot) this.focused = null;
      }
    }
  }

  /**
   * The no-camera view: nobody turns a phone, so everything turns round the reader's eye until the focused
   * project window is where the website was, as if the reader had turned to it (left or right, then up or
   * down). Angles are measured from the eye in the stage. Nothing turns while a window is held.
   */
  private turnToFocus(camera: THREE.Camera, dt: number): void {
    const focus = this.focused && !this.focused.closing && this.focused.leftAt < 0 ? this.focused : null;
    const amount = this.panAmount.step(focus ? 1 : 0, dt, 6, 1);
    if (this.carried) return;
    if (focus) this.panLook.copy(focus.look);
    this.stage.updateWorldMatrix(true, false);
    const eye = this.stage.worldToLocal(this.v1.setFromMatrixPosition(camera.matrixWorld));
    const look = this.panLook;
    const yaw = (Math.atan2(look.x - eye.x, eye.z - look.z) - Math.atan2(-eye.x, eye.z)) * amount;
    const pitch = -(Math.atan2(look.y - eye.y, eye.z - look.z) - Math.atan2(-eye.y, eye.z)) * amount;
    this.pan.quaternion.setFromAxisAngle(this.axisY, yaw).multiply(this.q1.setFromAxisAngle(this.axisX, pitch));
    this.pan.position.copy(eye).sub(this.v2.copy(eye).applyQuaternion(this.pan.quaternion));
  }

  // --- tapping ---

  /** The nearest window the ray meets (website or project), with the link under it if any. */
  private pickPanel(raycaster: THREE.Raycaster, needLink: boolean): Picked | null {
    if (this.fade < 0.3 || this.inFirstShow()) return null;
    let best: Picked | null = null;
    let bestDistance = Infinity;
    const test = (id: string, panel: Panel): void => {
      const distance = panel.hitPoint(raycaster, this.p2);
      if (distance < 0 || distance >= bestDistance) return;
      bestDistance = distance; // a nearer window hides what is behind it, link or not
      const found = panel.linkAt(this.p2);
      best = found || !needLink ? { id, panel, link: found?.link ?? { r: [0, 0, 0, 0], go: '' }, zone: found?.zone ?? 'page' } : null;
    };
    test('site', this.site);
    for (const slot of this.slots) {
      if (!slot.closing && slot.leftAt < 0 && slot.open.value > 0.6) test(slot.id, slot.panel);
    }
    return best;
  }

  // --- placing ---

  private inFirstShow(): boolean {
    return this.playing && this.time - this.shownAt < RISE.start + 0.85 * RISE.length;
  }

  /** stage: its rest pose, or on the way there from lying on the page (rise 0 to 1). */
  private stagePose(scale: number, rise: number): void {
    const preview = this.mode === 'preview';
    const centre = this.v1.copy(this.restCentre);
    if (!preview) centre.divideScalar(scale);
    this.stage.position.copy(centre).multiplyScalar(rise);
    this.stage.position.y += (1 - rise) * ((UNDERLAY.lift * 2) / scale);
    this.stage.quaternion.slerpQuaternions(ON_PAGE, this.restQuaternion, clamp01(rise));
    const width = lerp(1 / scale, this.restWidth, rise);
    const tall = lerp(PAGE_ASPECT / this.aspect, 1, clamp01(rise));
    this.stage.scale.set(width, width * tall, width);
  }

  /**
   * The rest pose, from where the reader is: the window faces them, comes part of the way towards them,
   * spans the view (and more on an upright phone) and sits above the CV in it, so the CV shows underneath.
   */
  private placeRest(camera: THREE.Camera, scale: number, blend: number): void {
    if (this.mode === 'preview') return; // fixed in the constructor
    this.root.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const toMap = this.toMap.copy(this.root.matrixWorld).invert();
    const eye = this.v1.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(toMap); // map units
    const distance = Math.max(eye.length() * scale, 1e-4); // sheet widths
    const facing = eye.normalize();
    if (facing.y < MIN_RISE) {
      const flat = Math.hypot(facing.x, facing.z) || 1;
      const across = Math.sqrt(1 - MIN_RISE * MIN_RISE) / flat;
      facing.set(facing.x * across, MIN_RISE, facing.z * across);
    }
    const phoneUp = this.v2.set(0, 1, 0).transformDirection(camera.matrixWorld).transformDirection(toMap);
    this.orient(facing, phoneUp, this.q1);
    const up = this.v3.set(0, 1, 0).applyQuaternion(this.q1);
    const right = this.v4.set(1, 0, 0).applyQuaternion(this.q1);

    // Its size, from how much the camera sees at the window's distance.
    const lens = camera as THREE.PerspectiveCamera;
    const fov = lens.isPerspectiveCamera ? THREE.MathUtils.degToRad(lens.fov) : Math.PI / 3;
    const aspect = lens.isPerspectiveCamera ? lens.aspect : 0.5;
    const away = distance * (1 - PLACE.lift);
    const viewHeight = 2 * away * Math.tan(fov / 2);
    const viewWidth = viewHeight * aspect;
    let width = Math.min(PLACE.widthOfView * viewWidth, (PLACE.heightOfView * viewHeight) / this.aspect);
    width = THREE.MathUtils.clamp(width, PLACE.min, PLACE.max) * PLACE.size;
    const height = width * this.aspect;
    // Wider than the view: to the right, so the left edge of its text is just inside the view's left edge.
    const across = Math.max(0, (0.5 - SITE.margin) * width - (0.5 - PLACE.edge) * viewWidth);

    const centre = this.v5
      .copy(facing)
      .multiplyScalar(distance * PLACE.lift)
      .addScaledVector(up, PLACE.top * viewHeight - height / 2)
      .addScaledVector(right, across);
    const lowest = centre.y - Math.abs(right.y) * (width / 2) - Math.abs(up.y) * (height / 2);
    if (lowest < FLOOR) centre.y += FLOOR - lowest;

    if (blend >= 1) {
      this.restQuaternion.copy(this.q1);
      this.restCentre.copy(centre);
      this.restWidth = width / scale;
    } else {
      this.restQuaternion.slerp(this.q1, blend);
      this.restCentre.lerp(centre, blend);
      this.restWidth = lerp(this.restWidth, width / scale, blend);
    }
  }

  /** The orientation facing along `facing` with `wanted` as its up, or the page's top when the two are close (as in the 3D CV). */
  private orient(facing: THREE.Vector3, wanted: THREE.Vector3, out: THREE.Quaternion): void {
    const pageUp = this.v3.set(0, 0, -1);
    pageUp.addScaledVector(facing, -pageUp.dot(facing));
    wanted.addScaledVector(facing, -wanted.dot(facing));
    const pageOk = pageUp.lengthSq() > 1e-4;
    const wantedOk = wanted.lengthSq() > 1e-4;
    if (pageOk) pageUp.normalize();
    if (wantedOk) wanted.normalize();
    const up = this.v4;
    if (wantedOk && !(pageOk && wanted.dot(pageUp) > SNAP_UP)) up.copy(wanted);
    else if (pageOk) up.copy(pageUp);
    else up.set(0, 1, 0).addScaledVector(facing, -facing.y).normalize();
    const right = this.s1.crossVectors(up, facing).normalize();
    up.crossVectors(facing, right);
    this.basis.makeBasis(right, up, facing);
    out.setFromRotationMatrix(this.basis);
  }

  /** The four sides of light from the page's corners (on the paper) to the website window's. */
  private updateBeam(opacity: number): void {
    this.beam.visible = opacity > 0.003;
    this.beamMaterial.uniforms.uOpacity.value = opacity;
    if (!this.beam.visible) return;
    this.root.updateWorldMatrix(true, true);
    this.inverse.copy(this.root.matrixWorld).invert();
    const pageW = this.underlay.scale.x / 2;
    const pageH = (this.underlay.scale.x * PAGE_ASPECT) / 2;
    const y = this.underlay.position.y;
    // Corners in order: top-left, top-right, bottom-right, bottom-left (page: its top is towards −Z).
    const page = [
      [-pageW, y, -pageH],
      [pageW, y, -pageH],
      [pageW, y, pageH],
      [-pageW, y, pageH],
    ];
    const half = this.aspect / 2;
    const corners = [
      [-0.5, half],
      [0.5, half],
      [0.5, -half],
      [-0.5, -half],
    ];
    const array = this.beamPositions.array as Float32Array;
    for (let side = 0; side < 4; side++) {
      const a = side;
      const b = (side + 1) % 4;
      const o = side * 12;
      array.set(page[a], o);
      array.set(page[b], o + 3);
      this.site.group.localToWorld(this.v1.set(corners[a][0], corners[a][1], 0)).applyMatrix4(this.inverse);
      array[o + 6] = this.v1.x;
      array[o + 7] = this.v1.y;
      array[o + 8] = this.v1.z;
      this.site.group.localToWorld(this.v1.set(corners[b][0], corners[b][1], 0)).applyMatrix4(this.inverse);
      array[o + 9] = this.v1.x;
      array[o + 10] = this.v1.y;
      array[o + 11] = this.v1.z;
    }
    this.beamPositions.needsUpdate = true;
  }

  /** In AR: a pill pointing to the newest project window while the phone is not aimed at it. */
  private updateHint(camera: THREE.Camera, dt: number): void {
    const open = this.focused;
    let want = 0;
    if (this.mode === 'ar' && open && !open.closing && open.leftAt < 0 && this.time - open.startAt > HINT.delay && this.fade > 0.5) {
      open.panel.group.updateWorldMatrix(true, false);
      const centre = this.v1.setFromMatrixPosition(open.panel.group.matrixWorld);
      const ahead = this.v2.copy(centre).applyMatrix4(camera.matrixWorldInverse);
      const ndc = centre.project(camera);
      const inView = ahead.z < 0 && Math.abs(ndc.x) < 0.85 && Math.abs(ndc.y) < 0.9;
      if (!inView) {
        want = 1;
        if (Math.abs(ahead.x) >= Math.abs(ahead.y)) this.hintSide = ahead.x >= 0 ? 'right' : 'left';
        else this.hintSide = ahead.y >= 0 ? 'up' : 'down';
      }
    }
    const fade = this.hintFade.step(want, dt, 9, 1);
    this.hint.visible = fade > 0.01;
    if (!this.hint.visible) return;
    const side = this.hintSide;
    let texture = this.hintTextures[side];
    if (!texture) {
      texture = hintTexture(HINT_TEXT[side]);
      this.hintTextures[side] = texture;
    }
    if (this.hintMaterial.map !== texture) {
      this.hintMaterial.map = texture;
      this.hintMaterial.needsUpdate = true;
    }
    this.hintMaterial.opacity = fade;
    const lens = camera as THREE.PerspectiveCamera;
    const fov = lens.isPerspectiveCamera ? THREE.MathUtils.degToRad(lens.fov) : Math.PI / 3;
    const aspect = lens.isPerspectiveCamera ? lens.aspect : 0.5;
    // Camera-locked, half way to the website: it draws over everything (no depth test) either way.
    const eye = this.v4.setFromMatrixPosition(camera.matrixWorld);
    const distance = Math.max(0.5 * eye.distanceTo(this.v5.setFromMatrixPosition(this.stage.matrixWorld)), 1e-3);
    const viewHeight = 2 * distance * Math.tan(fov / 2);
    const width = Math.min(HINT.width * viewHeight * aspect, HINT.widthOfHeight * viewHeight);
    this.root.updateWorldMatrix(true, false);
    this.inverse.copy(this.root.matrixWorld).invert();
    this.hintMatrix
      .compose(this.v3.set(0, -HINT.down * viewHeight, -distance), this.identity, this.s1.set(width, width, width))
      .premultiply(camera.matrixWorld)
      .premultiply(this.inverse);
    this.hintMatrix.decompose(this.hint.position, this.hint.quaternion, this.hint.scale);
  }

  /** Uploads the pictures and compiles the shaders before anything shows, so the first frames do not stall. */
  private warmUp(camera: THREE.Camera): void {
    this.warmed = true;
    try {
      this.renderer.initTexture(this.page);
      let top: THREE.Object3D = this.root;
      while (top.parent) top = top.parent;
      this.renderer.compile(this.root, camera, top as THREE.Scene);
    } catch (error) {
      console.warn('[map] warm-up skipped', error);
    }
  }
}

export async function createSiteMap(context: MapContext): Promise<SiteMap> {
  // The CV page, the website's top bar and its first screen, so the window is whole when it appears.
  const first = PAGE.tiles.slice(0, 2).map((tile) => loadPicture(tile.file));
  const [page] = await Promise.all([loadPage(), loadPicture(PAGE.bar.file), ...first]);
  return new SiteMap(context, page);
}
