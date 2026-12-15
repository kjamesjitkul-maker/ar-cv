// Dev tool, not part of the site: compiles the tracking target from
// src/assets/sheet/sheet.png, tests it against simulated phone-camera views,
// and saves it to src/assets/sheet/sheet.mind. See docs/make-target.md.
//
// The simulated views come from a virtual camera filming the sheet on a desk
// (three.js), with blur, noise and dim light added. Each view runs MindAR's own
// detector, matcher and tracker, and compares where MindAR thinks the page
// corners are with where they really are.

import * as THREE from 'three';
import { Compiler, Controller, type ModelViewTransform } from 'mind-ar/dist/mindar-image.prod.js';
import sheetUrl from '../src/assets/sheet/sheet.png?url';

const params = new URLSearchParams(location.search);
// ?img=/private/other.png compiles and tests another image (it is never saved).
const imageUrl = params.get('img') ?? sheetUrl;
const isRealSheet = !params.has('img');

const logEl = document.querySelector<HTMLPreElement>('#log')!;
const viewsEl = document.querySelector<HTMLDivElement>('#views')!;
const compileButton = document.querySelector<HTMLButtonElement>('#compile')!;
const testButton = document.querySelector<HTMLButtonElement>('#test')!;
const saveButton = document.querySelector<HTMLButtonElement>('#save')!;

interface ViewResult {
  name: string;
  found: boolean;
  featurePoints: number;
  trackedPoints: number;
  /** Mean distance between MindAR's page corners and the true ones, as % of the frame diagonal. */
  cornerError: number | null;
}

interface SequenceResult {
  name: string;
  frames: number;
  trackedFrames: number;
  worstError: number;
}

const lab = {
  imageUrl,
  stats: null as null | Record<string, unknown>,
  views: [] as ViewResult[],
  sequences: [] as SequenceResult[],
  saved: '' as string,
  done: false,
  error: '' as string,
};
(window as unknown as { __lab: typeof lab }).__lab = lab;

function log(line: string): void {
  logEl.textContent += `${line}\n`;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`cannot load ${url}`));
    image.src = url;
  });
}

/** mulberry32: seeded, so every run makes the same noise. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- compile

let sheetImage: HTMLImageElement;
let compiled: Uint8Array | null = null;

async function compile(): Promise<void> {
  compileButton.disabled = true;
  sheetImage = await loadImage(imageUrl);
  log(`Compiling ${imageUrl} (${sheetImage.width} x ${sheetImage.height} px)…`);
  const compiler = new Compiler();
  const started = performance.now();
  let lastShown = 0;
  const [target] = await compiler.compileImageTargets([sheetImage], (percent) => {
    if (percent - lastShown >= 25) {
      lastShown = percent;
      log(`  ${Math.round(percent)}%`);
    }
  });
  compiled = compiler.exportData();
  const detectionPoints = target.matchingData.map((k) => k.maximaPoints.length + k.minimaPoints.length);
  const trackingPoints = target.trackingData.map((k) => `${k.points.length} on the ${k.width} px copy`);
  lab.stats = {
    seconds: Math.round((performance.now() - started) / 100) / 10,
    bytes: compiled.byteLength,
    detectionPointsPerScale: detectionPoints,
    detectionPointsTotal: detectionPoints.reduce((a, b) => a + b, 0),
    trackingPoints,
  };
  log(`Compiled in ${lab.stats.seconds} s, ${Math.round(compiled.byteLength / 1024)} KB.`);
  log(`  Detection points per scale (largest first): ${detectionPoints.join(', ')}`);
  log(`  Tracking points: ${trackingPoints.join('; ')}`);
  testButton.disabled = false;
  saveButton.disabled = !isRealSheet;
}

// ---------------------------------------------------------------- simulated camera

interface View {
  name: string;
  /** Frame size in pixels; phones in portrait give 480 x 640. */
  size?: [number, number];
  /** Distance from the point the camera aims at, in metres (the sheet is 0.21 m wide). */
  distance: number;
  /** Degrees away from looking straight down. */
  tilt?: number;
  /** Degrees around the sheet; 0 means from the bottom edge, where a reader sits. */
  heading?: number;
  /** Degrees the phone is turned in the hand. */
  roll?: number;
  /** Point the camera aims at, in metres from the sheet's centre: [right, towards the bottom edge]. */
  aim?: [number, number];
  /** Brightness, 1 = normal. */
  light?: number;
  /** Extra blur in pixels, for an out-of-focus or shaky phone. */
  blur?: number;
}

const PAGE_WIDTH_M = 0.21;
const PHONE_HFOV = 69; // iPhone main camera, horizontal, in a 4:3 frame

class Studio {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 4 / 3, 0.01, 20);
  readonly paper: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly desk: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly pageHeight: number;
  readonly frame = document.createElement('canvas');

  constructor(image: HTMLImageElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.pageHeight = (PAGE_WIDTH_M * image.height) / image.width;

    const sheetTexture = new THREE.Texture(image);
    sheetTexture.colorSpace = THREE.SRGBColorSpace;
    sheetTexture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    sheetTexture.needsUpdate = true;
    this.paper = new THREE.Mesh(
      new THREE.PlaneGeometry(PAGE_WIDTH_M, this.pageHeight),
      new THREE.MeshBasicMaterial({ map: sheetTexture }),
    );
    this.paper.rotation.x = -Math.PI / 2; // lying flat, top edge towards -z
    this.scene.add(this.paper);

    // A desk with some grain, so the background is not unrealistically clean.
    const grain = document.createElement('canvas');
    grain.width = 512;
    grain.height = 512;
    const g = grain.getContext('2d')!;
    const random = seededRandom(7);
    g.fillStyle = '#6b5a4a';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 900; i += 1) {
      const shade = 70 + Math.floor(random() * 60);
      g.strokeStyle = `rgba(${shade}, ${shade - 12}, ${shade - 24}, 0.35)`;
      g.lineWidth = 1 + random() * 3;
      const y = random() * 512;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(170, y + random() * 20 - 10, 340, y + random() * 20 - 10, 512, y + random() * 16 - 8);
      g.stroke();
    }
    const deskTexture = new THREE.CanvasTexture(grain);
    deskTexture.colorSpace = THREE.SRGBColorSpace;
    deskTexture.wrapS = deskTexture.wrapT = THREE.RepeatWrapping;
    deskTexture.repeat.set(3, 3);
    this.desk = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), new THREE.MeshBasicMaterial({ map: deskTexture }));
    this.desk.rotation.x = -Math.PI / 2;
    this.desk.position.y = -0.0005;
    this.scene.add(this.desk);
  }

  /** Renders one camera frame and returns it, plus where the page corners really are in it. */
  shoot(view: View, noiseSeed: number): { frame: HTMLCanvasElement; corners: THREE.Vector2[] } {
    const [width, height] = view.size ?? [640, 480];
    this.renderer.setSize(width, height, false);
    const hfov = (PHONE_HFOV * Math.PI) / 180;
    const horizontalSpan = Math.max(width, height) === width ? hfov : 2 * Math.atan(Math.tan(hfov / 2) * (width / height));
    this.camera.fov = (2 * Math.atan(Math.tan(horizontalSpan / 2) * (height / width)) * 180) / Math.PI;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    const tilt = THREE.MathUtils.degToRad(view.tilt ?? 0);
    const heading = THREE.MathUtils.degToRad(view.heading ?? 0);
    const [aimX, aimZ] = view.aim ?? [0, 0];
    const aim = new THREE.Vector3(aimX, 0, aimZ);
    const direction = new THREE.Vector3(Math.sin(tilt) * Math.sin(heading), Math.cos(tilt), Math.sin(tilt) * Math.cos(heading));
    this.camera.position.copy(aim).addScaledVector(direction, view.distance);
    this.camera.up.set(-Math.sin(heading), 0, -Math.cos(heading)); // the sheet's top edge is "up" in the picture
    this.camera.lookAt(aim);
    this.camera.rotateZ(THREE.MathUtils.degToRad(view.roll ?? 0));
    this.camera.updateMatrixWorld();

    const light = view.light ?? 1;
    this.paper.material.color.setScalar(light);
    this.desk.material.color.setScalar(light);
    this.renderer.render(this.scene, this.camera);

    this.frame.width = width;
    this.frame.height = height;
    const context = this.frame.getContext('2d', { willReadFrequently: true })!;
    context.filter = view.blur ? `blur(${view.blur}px)` : 'none';
    context.drawImage(this.renderer.domElement, 0, 0);
    context.filter = 'none';
    // Camera noise
    const pixels = context.getImageData(0, 0, width, height);
    const random = seededRandom(noiseSeed);
    for (let i = 0; i < pixels.data.length; i += 4) {
      const noise = (random() + random() + random() - 1.5) * 9;
      pixels.data[i] += noise;
      pixels.data[i + 1] += noise;
      pixels.data[i + 2] += noise;
    }
    context.putImageData(pixels, 0, 0);

    const half = PAGE_WIDTH_M / 2;
    const halfH = this.pageHeight / 2;
    // Top-left, top-right, bottom-right, bottom-left of the sheet, as seen in the frame.
    const corners = [
      new THREE.Vector3(-half, 0, -halfH),
      new THREE.Vector3(half, 0, -halfH),
      new THREE.Vector3(half, 0, halfH),
      new THREE.Vector3(-half, 0, halfH),
    ].map((corner) => {
      const p = corner.project(this.camera);
      return new THREE.Vector2(((p.x + 1) / 2) * width, ((1 - p.y) / 2) * height);
    });
    return { frame: this.frame, corners };
  }
}

/** Where MindAR's pose puts the page corners in the frame, in pixels. */
function mindarCorners(controller: Controller, pose: ModelViewTransform, width: number, height: number): THREE.Vector2[] {
  const k = controller.projectionTransform;
  return [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map(([x, y]) => {
    const cx = pose[0][0] * x + pose[0][1] * y + pose[0][3];
    const cy = pose[1][0] * x + pose[1][1] * y + pose[1][3];
    const cz = pose[2][0] * x + pose[2][1] * y + pose[2][3];
    return new THREE.Vector2((k[0][0] * cx) / cz + k[0][2], (k[1][1] * cy) / cz + k[1][2]);
  });
}

function cornerError(a: THREE.Vector2[], b: THREE.Vector2[], width: number, height: number): number {
  const mean = a.reduce((sum, p, i) => sum + p.distanceTo(b[i]), 0) / a.length;
  return (100 * mean) / Math.hypot(width, height);
}

const controllers = new Map<string, Controller>();
function controllerFor(width: number, height: number, frame: HTMLCanvasElement): Controller {
  const key = `${width}x${height}`;
  let controller = controllers.get(key);
  if (!controller) {
    controller = new Controller({ inputWidth: width, inputHeight: height });
    controller.addImageTargetsFromBuffer(compiled!);
    controller.dummyRun(frame);
    controllers.set(key, controller);
  }
  return controller;
}

function thumbnail(name: string, frame: HTMLCanvasElement, line: string, ok: boolean, truth: THREE.Vector2[], seen: THREE.Vector2[] | null): void {
  const figure = document.createElement('figure');
  const canvas = document.createElement('canvas');
  canvas.width = frame.width;
  canvas.height = frame.height;
  const context = canvas.getContext('2d')!;
  context.drawImage(frame, 0, 0);
  const outline = (points: THREE.Vector2[], colour: string): void => {
    context.strokeStyle = colour;
    context.lineWidth = 3;
    context.beginPath();
    points.forEach((p, i) => (i === 0 ? context.moveTo(p.x, p.y) : context.lineTo(p.x, p.y)));
    context.closePath();
    context.stroke();
  };
  outline(truth, 'rgba(0, 160, 255, 0.9)');
  if (seen) outline(seen, 'rgba(255, 40, 120, 0.95)');
  const caption = document.createElement('figcaption');
  caption.innerHTML = `<strong>${name}</strong><br><span class="${ok ? 'ok' : 'bad'}">${line}</span>`;
  figure.append(canvas, caption);
  viewsEl.append(figure);
}

const VIEWS: View[] = [
  { name: 'Above, 35 cm', distance: 0.35 },
  { name: 'Above, 50 cm', distance: 0.5 },
  { name: 'Above, 65 cm', distance: 0.65 },
  { name: 'Portrait phone, 40 cm', size: [480, 640], distance: 0.4 },
  { name: 'Tilted 30°, 40 cm', distance: 0.4, tilt: 30 },
  { name: 'Tilted 45°, 40 cm', distance: 0.4, tilt: 45 },
  { name: 'Tilted 60°, 45 cm', distance: 0.45, tilt: 60 },
  { name: 'From the side, 45°', distance: 0.42, tilt: 45, heading: 90 },
  { name: 'Phone turned 90°', distance: 0.4, roll: 90 },
  { name: 'Upside down', distance: 0.4, tilt: 20, heading: 180 },
  { name: 'Close, 22 cm', distance: 0.22 },
  { name: 'Close on a corner', distance: 0.22, aim: [0.06, 0.09] },
  { name: 'Half the sheet', distance: 0.3, aim: [0.0, 0.13] },
  { name: 'Dim light', distance: 0.4, tilt: 25, light: 0.45 },
  { name: 'Out of focus', distance: 0.4, tilt: 25, blur: 1.6 },
  { name: 'Tilted, turned, far', distance: 0.6, tilt: 40, heading: 35, roll: 15 },
];

async function testViews(): Promise<void> {
  testButton.disabled = true;
  viewsEl.textContent = '';
  lab.views = [];
  const studio = new Studio(sheetImage);
  log('\nSingle frames (blue: true page outline, pink: where MindAR puts it):');
  for (const [index, view] of VIEWS.entries()) {
    const { frame, corners } = studio.shoot(view, 100 + index);
    const controller = controllerFor(frame.width, frame.height, frame);
    const { featurePoints } = await controller.detect(frame);
    const { modelViewTransform } = await controller.match(featurePoints, 0);
    let result: ViewResult = { name: view.name, found: false, featurePoints: featurePoints.length, trackedPoints: 0, cornerError: null };
    let seen: THREE.Vector2[] | null = null;
    if (modelViewTransform) {
      let pose: ModelViewTransform = modelViewTransform;
      let tracked = 0;
      for (let step = 0; step < 2; step += 1) {
        const points = await controller.track(frame, pose, 0);
        tracked = points.worldCoords.length;
        const next = await controller.trackUpdate(pose, points);
        if (!next) break;
        pose = next;
      }
      seen = mindarCorners(controller, pose, sheetImage.width, sheetImage.height);
      result = { ...result, found: true, trackedPoints: tracked, cornerError: cornerError(seen, corners, frame.width, frame.height) };
    }
    lab.views.push(result);
    const ok = result.found && result.trackedPoints >= 8 && (result.cornerError ?? 99) < 2;
    const line = result.found
      ? `found · ${result.trackedPoints} tracked points · corner error ${result.cornerError!.toFixed(2)}%`
      : `NOT found (${result.featurePoints} feature points)`;
    log(`  ${ok ? 'PASS' : 'FAIL'}  ${view.name}: ${line}`);
    thumbnail(view.name, frame, line, ok, corners, seen);
  }

  // Tracking over time: MindAR finds the page once, then follows it frame by frame
  // (no re-detection), the way it does while a reader moves the phone.
  log('\nFollowing the sheet while the phone moves (30 fps):');
  const moves: { name: string; frames: number; at: (t: number) => View }[] = [
    { name: 'Slow orbit, 40° in 2 s', frames: 60, at: (t) => ({ name: '', distance: 0.42, tilt: 35, heading: -20 + 40 * t }) },
    { name: 'Moving closer, 55 to 28 cm', frames: 60, at: (t) => ({ name: '', distance: 0.55 - 0.27 * t, tilt: 30 }) },
    { name: 'Hand shake', frames: 60, at: (t) => ({ name: '', distance: 0.4, tilt: 30 + 3 * Math.sin(t * 40), heading: 4 * Math.sin(t * 31), roll: 2 * Math.sin(t * 23) }) },
    { name: 'Quick pan, 30° in 0.5 s', frames: 15, at: (t) => ({ name: '', distance: 0.4, tilt: 30, heading: 30 * t }) },
    { name: 'Tilting steeper, 20° to 65°', frames: 60, at: (t) => ({ name: '', distance: 0.45, tilt: 20 + 45 * t }) },
  ];
  lab.sequences = [];
  for (const [index, move] of moves.entries()) {
    const first = studio.shoot(move.at(0), 500 + index);
    const controller = controllerFor(first.frame.width, first.frame.height, first.frame);
    const { featurePoints } = await controller.detect(first.frame);
    let pose = (await controller.match(featurePoints, 0)).modelViewTransform ?? null;
    let trackedFrames = 0;
    let worstError = 0;
    for (let f = 1; f <= move.frames && pose; f += 1) {
      const { frame, corners } = studio.shoot(move.at(f / move.frames), 600 + index * 100 + f);
      const points = await controller.track(frame, pose, 0);
      const next = await controller.trackUpdate(pose, points);
      if (!next) break;
      pose = next;
      worstError = Math.max(worstError, cornerError(mindarCorners(controller, pose, sheetImage.width, sheetImage.height), corners, frame.width, frame.height));
      trackedFrames += 1;
    }
    lab.sequences.push({ name: move.name, frames: move.frames, trackedFrames, worstError });
    const ok = trackedFrames === move.frames && worstError < 2.5;
    log(`  ${ok ? 'PASS' : 'FAIL'}  ${move.name}: followed ${trackedFrames}/${move.frames} frames, worst corner error ${worstError.toFixed(2)}%`);
  }
  const passed = lab.views.filter((v) => v.found && v.trackedPoints >= 8 && (v.cornerError ?? 99) < 2).length;
  log(`\n${passed}/${VIEWS.length} single frames passed.`);
  testButton.disabled = false;
}

// ---------------------------------------------------------------- save

async function save(): Promise<void> {
  if (!compiled || !isRealSheet) return;
  saveButton.disabled = true;
  const response = await fetch('/__save-target', { method: 'POST', body: compiled.slice().buffer });
  lab.saved = await response.text();
  log(`\n${response.ok ? 'Saved' : 'Save failed'}: ${lab.saved}`);
  saveButton.disabled = false;
}

compileButton.addEventListener('click', () => void compile().catch(report));
testButton.addEventListener('click', () => void testViews().catch(report));
saveButton.addEventListener('click', () => void save().catch(report));

function report(error: unknown): void {
  lab.error = error instanceof Error ? error.message : String(error);
  log(`\nError: ${lab.error}`);
  console.error(error);
}

if (params.has('auto')) {
  void (async () => {
    try {
      await compile();
      await testViews();
      if (params.has('save')) await save();
    } catch (error) {
      report(error);
    } finally {
      lab.done = true;
    }
  })();
}
