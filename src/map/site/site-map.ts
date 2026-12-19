// The website view (James, 19 Dec 2026): "instead of scanning the CV and it would show the digitalized
// version of the CV, I want to show basically the website version of it, so reader can click into each
// project and they would see the example of it ... when they click, it would come to the side ... they can
// either choose to close it or they could click a new one and then it would move out and then they have
// to move their phone to see it." And: "make it big ... with the CV as a smaller underlay underneath."
//
// The reader points the phone at the CV. A light sweeps down the page, a copy of it peels off, grows and
// turns into James's website: a big floating browser window above the CV, which stays on the paper as a
// glowing underlay. The website scrolls under a finger, and its links work: the menu jumps to a section,
// a project card opens that project. A project's page slides out from behind the website to its right, a
// little turned towards the reader, so they move the phone to read it. It has the site's close button, its
// screenshots (tap a thumbnail to change the big one), its links and Previous/Next. Opening another
// project sends the open one away and brings the new one out in its place.
//
// Spaces: root is in map space (map-contract.ts); the app places and sizes it. `stage` is the website
// window's frame, in panel units: the window is 1 wide and `aspect` tall, centred, +z towards the reader.
// The projects' pages hang from `pan` inside it, which turns everything round the reader's eye in the
// no-camera view, where there is no phone to turn.

import * as THREE from 'three';
import type { MapContext, MapFrame, MapModule } from '../../stage/map-contract';
import { loadPage, PAGE_ASPECT } from '../cv/assets';
import { clamp01, easeOutBack, lerp, progress, smoothstep, Spring } from '../motion';
import { loadPicture, PAGE, PROJECTS, SITE_HOST, type Link } from './data';
import { Panel } from './panel';

/** The website window, in the page's CSS px: a browser strip, then the page in view under its own top bar. */
const SITE = { chrome: 46, view: 1150, radius: 18 };
/** A project's page: its width in panel units (the website is 1 wide), the gap to the website and its turn. */
const DETAIL = { width: 0.7, gap: 0.05, turn: THREE.MathUtils.degToRad(33), radius: 18 };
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
const SNAP_UP = Math.cos(THREE.MathUtils.degToRad(35));
/**
 * Where the website comes to rest, from where the reader is when the CV is found (or placed): this share of
 * the way from the CV to the phone; this share of the view's height tall (at most this share of its width
 * wide); its top edge this share of the view's height above the line to the CV's centre. The phone points
 * at the CV then, so the window fills the top of the screen and the CV shows underneath it. Its width stays
 * between these many sheet widths.
 */
const PLACE = { lift: 0.34, height: 0.6, width: 0.9, top: 0.43, min: 1.1, max: 4.2 };
/** The no-camera view: the reader's side, how far out the website comes, its width and height above the paper (map units). */
const PREVIEW = { reader: new THREE.Vector3(0, 0.55, 0.835).normalize(), lift: 0.3, width: 0.9, above: 0.24 };
/** The hint shown while an open project is off screen. */
const HINT = { width: 0.78, widthOfHeight: 0.4, down: 0.36, delay: 0.7 };
/** The page lying on the paper: how far above it (sheet widths) and how bright its glow. */
const UNDERLAY = { lift: 0.002, glow: 0.55, margin: 0.09 };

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

interface Slot {
  id: string;
  panel: Panel;
  /** 0 tucked behind the website, 1 out at its side. */
  open: Spring;
  /** Opening waits for the one before it to start moving out. */
  startAt: number;
  closing: boolean;
  /** When it started moving out to make room for another, or -1. */
  leftAt: number;
}

interface Picked {
  id: string;
  panel: Panel;
  link: Link;
  inBar: boolean;
}

function chromeTexture(): THREE.CanvasTexture {
  const scale = 2;
  const w = PAGE.width * scale;
  const h = SITE.chrome * scale;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  if (g) {
    g.scale(scale, scale);
    g.fillStyle = '#25221f';
    g.fillRect(0, 0, PAGE.width, SITE.chrome);
    ['#ff6159', '#ffbd2e', '#28c941'].forEach((colour, i) => {
      g.fillStyle = colour;
      g.beginPath();
      g.arc(24 + i * 20, SITE.chrome / 2, 6, 0, Math.PI * 2);
      g.fill();
    });
    const pill = { x: 130, y: 9, w: PAGE.width - 260, h: SITE.chrome - 18 };
    g.fillStyle = 'rgba(255, 255, 255, 0.09)';
    g.beginPath();
    g.roundRect(pill.x, pill.y, pill.w, pill.h, pill.h / 2);
    g.fill();
    g.font = '500 15px "Geist Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const textWidth = g.measureText(SITE_HOST).width;
    const startX = PAGE.width / 2 - (textWidth + 20) / 2;
    // A small padlock.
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
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function hintTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 120;
  const g = canvas.getContext('2d');
  if (g) {
    g.font = '600 42px "Geist Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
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
  readonly view?: { target: [number, number, number]; radius: number };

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
  private readonly hintTextures: { right: THREE.CanvasTexture | null; left: THREE.CanvasTexture | null } = { right: null, left: null };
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
  private readonly panAmount = new Spring(0);
  private readonly hintFade = new Spring(0);
  private hintSide: 'right' | 'left' = 'right';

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
  private readonly s1 = new THREE.Vector3();
  private readonly p2 = new THREE.Vector2();
  private readonly axisY = new THREE.Vector3(0, 1, 0);
  private readonly identity = new THREE.Quaternion();

  constructor(context: MapContext, page: THREE.Texture) {
    this.renderer = context.renderer;
    this.mode = context.mode;
    this.reduced = context.reducedMotion;
    this.page = page;
    page.anisotropy = Math.max(page.anisotropy, context.renderer.capabilities.getMaxAnisotropy());
    this.chrome = chromeTexture();

    // The website window.
    this.site = new Panel({
      part: PAGE,
      windowHeight: SITE.chrome + SITE.view,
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

    // The hint that points to an open project the phone is not aimed at.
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
      const target = this.v4.copy(this.restCentre).addScaledVector(up, -0.2);
      this.view = { target: [target.x, target.y, target.z], radius: 0.5 * height + 0.2 };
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
    const panel = key === 'site' ? this.site : (this.currentSlot()?.id === key ? this.currentSlot()?.panel : null);
    if (!panel) return true;
    const picked = this.picked && this.picked.panel === panel && this.picked.link.go === go ? this.picked : null;
    if (picked) panel.flash(picked.link, picked.inBar);
    if (go.startsWith('p:')) this.openProject(go.slice(2));
    else if (go.startsWith('y:')) this.site.scrollTo(Number(go.slice(2)));
    else if (go === 'close') this.closeProject();
    else if (go.startsWith('thumb:')) panel.showScreenshot(Number(go.slice(6)));
    else if (go.startsWith('url:')) window.open(go.slice(4), '_blank', 'noopener');
    return true; // the website is the content: the app opens no cards
  }

  focus(id: string | null): void {
    if (id === null) this.closeProject();
  }

  hover(id: string | null): void {
    const picked = id && this.picked && `${this.picked.id}|${this.picked.link.go}` === id ? this.picked : null;
    if (this.hovered && this.hovered.panel !== picked?.panel) this.hovered.panel.hover(null);
    this.hovered = picked;
    if (picked) picked.panel.hover(picked.link, picked.inBar);
  }

  /** A finger or the mouse starts dragging here: the page under it is the one that scrolls. */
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
    if (!this.camera || this.fade < 0.3) return;
    panel.dragBy((dy / panel.screenShare(this.camera)) * panel.height);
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

    // In the no-camera view nobody turns a phone, so an open project turns into view by itself.
    const open = this.currentSlot();
    const panTarget = this.mode === 'preview' && open && !open.closing ? 1 : 0;
    const pan = this.panAmount.step(panTarget, dt, 6, 1);
    if (this.mode === 'preview') {
      // Turn everything round the camera until the project is where the website was, as if the reader had
      // turned. Angles are measured as atan2(x, -z) in the stage (a turn by a about +y lowers them by a).
      this.stage.updateWorldMatrix(true, false);
      const eye = this.stage.worldToLocal(this.v1.setFromMatrixPosition(camera.matrixWorld));
      const toSite = Math.atan2(-eye.x, eye.z);
      const toProject = Math.atan2(this.openX() - eye.x, eye.z - this.openZ());
      const angle = (toProject - toSite) * pan;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      this.pan.quaternion.setFromAxisAngle(this.axisY, angle);
      this.pan.position.set(eye.x - (eye.x * c + eye.z * s), 0, eye.z - (-eye.x * s + eye.z * c));
    }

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
    for (const slot of this.slots) slot.panel.dispose();
    this.slots.length = 0;
    this.site.dispose();
    this.root.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
    this.chrome.dispose();
    this.hintTextures.right?.dispose();
    this.hintTextures.left?.dispose();
    this.page.dispose(); // frees this renderer's copy; the next view uploads its own
    this.root.removeFromParent();
  }

  // --- projects ---

  private currentSlot(): Slot | null {
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const slot = this.slots[i];
      if (slot.leftAt < 0 && !slot.closing) return slot;
    }
    return null;
  }

  private openProject(id: string): void {
    const project = PROJECTS[id];
    if (!project) return;
    const current = this.currentSlot();
    if (current?.id === id) return;
    if (current) current.leftAt = this.time;
    const panel = new Panel({
      part: project,
      windowHeight: (this.aspect * project.width) / DETAIL.width,
      barOverlaps: false,
      radius: DETAIL.radius,
      paper: PAPER,
    });
    panel.setOpacity(0);
    this.pan.add(panel.group);
    this.slots.push({ id, panel, open: new Spring(0), startAt: this.time + (current ? 0.14 : 0), closing: false, leftAt: -1 });
  }

  private closeProject(): void {
    const current = this.currentSlot();
    if (current) current.closing = true;
  }

  /** Where an open project's page sits beside the website (panel units). */
  private openX(): number {
    return 0.5 + DETAIL.gap + (DETAIL.width / 2) * Math.cos(DETAIL.turn);
  }

  private openZ(): number {
    return (DETAIL.width / 2) * Math.sin(DETAIL.turn);
  }

  private updateSlots(dt: number): void {
    const tuckX = 0.5 - DETAIL.width / 2 - 0.02;
    const tuckZ = -0.09;
    const openX = this.openX();
    const openZ = this.openZ();
    for (let i = this.slots.length - 1; i >= 0; i--) {
      const slot = this.slots[i];
      const leaving = slot.leftAt >= 0 ? clamp01((this.time - slot.leftAt) / 0.5) : 0;
      // A page waits behind the website until its first pictures are in, so it never slides out blank.
      const ready = slot.panel.ready || this.time - slot.startAt > 2.5;
      const want = slot.closing || this.time < slot.startAt || !ready ? 0 : 1;
      const p = this.reduced ? slot.open.step(want, dt, 14, 1) : slot.open.step(want, dt, 7.5, 0.72);
      const out = leaving * leaving * (3 - 2 * leaving);
      const turn = -DETAIL.turn * Math.min(p, 1.1) - 0.55 * out;
      const group = slot.panel.group;
      group.position.set(lerp(tuckX, openX, p) + 0.6 * out, 0, lerp(tuckZ, openZ, p) + 0.22 * out);
      group.quaternion.setFromAxisAngle(this.axisY, turn);
      group.scale.setScalar(DETAIL.width * (this.reduced ? 1 : lerp(0.9, 1, clamp01(p))));
      slot.panel.setOpacity(this.fade * smoothstep(0.05, 0.4, p) * (1 - out));
      slot.panel.update(dt, this.time);
      const gone = (slot.closing && p < 0.03) || leaving >= 1;
      if (gone) {
        slot.panel.dispose();
        this.slots.splice(i, 1);
        if (this.scrolling === slot.panel) this.scrolling = null;
        if (this.hovered?.panel === slot.panel) this.hovered = null;
        if (this.picked?.panel === slot.panel) this.picked = null;
      }
    }
  }

  // --- tapping ---

  /** The nearest window the ray meets (website or open project), with the link under it if any. */
  private pickPanel(raycaster: THREE.Raycaster, needLink: boolean): Picked | null {
    if (this.fade < 0.3 || this.inFirstShow()) return null;
    const open = this.currentSlot();
    let best: Picked | null = null;
    let bestDistance = Infinity;
    const candidates: { id: string; panel: Panel }[] = [{ id: 'site', panel: this.site }];
    if (open && open.open.value > 0.6) candidates.push({ id: open.id, panel: open.panel });
    for (const { id, panel } of candidates) {
      const distance = panel.hitPoint(raycaster, this.p2);
      if (distance < 0 || distance >= bestDistance) continue;
      bestDistance = distance; // a nearer window hides what is behind it, link or not
      const found = panel.linkAt(this.p2);
      best =
        found || !needLink ? { id, panel, link: found?.link ?? { r: [0, 0, 0, 0], go: '' }, inBar: found?.inBar ?? false } : null;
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
   * fills much of the view and sits above the CV in it, so the CV shows underneath.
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
    let height = PLACE.height * viewHeight;
    let width = height / this.aspect;
    if (width > PLACE.width * viewHeight * aspect) width = PLACE.width * viewHeight * aspect;
    width = THREE.MathUtils.clamp(width, PLACE.min, PLACE.max);
    height = width * this.aspect;

    const centre = this.v5
      .copy(facing)
      .multiplyScalar(distance * PLACE.lift)
      .addScaledVector(up, PLACE.top * viewHeight - height / 2);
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

  /** The four sides of light from the page's corners (on the paper) to the window's. */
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

  /** In AR: a pill pointing to an open project the phone is not aimed at. */
  private updateHint(camera: THREE.Camera, dt: number): void {
    const open = this.currentSlot();
    let want = 0;
    if (this.mode === 'ar' && open && !open.closing && this.time - open.startAt > HINT.delay && this.fade > 0.5) {
      open.panel.group.updateWorldMatrix(true, false);
      const centre = this.v1.setFromMatrixPosition(open.panel.group.matrixWorld);
      const ahead = this.v2.copy(centre).applyMatrix4(camera.matrixWorldInverse);
      const ndc = centre.project(camera);
      const inView = ahead.z < 0 && Math.abs(ndc.x) < 0.85 && Math.abs(ndc.y) < 1;
      if (!inView) {
        want = 1;
        this.hintSide = ahead.x >= 0 ? 'right' : 'left';
      }
    }
    const fade = this.hintFade.step(want, dt, 9, 1);
    this.hint.visible = fade > 0.01;
    if (!this.hint.visible) return;
    const side = this.hintSide;
    let texture = this.hintTextures[side];
    if (!texture) {
      texture = hintTexture(side === 'right' ? 'Move your phone right to see the project  →' : '←  Move your phone left to see the project');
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
