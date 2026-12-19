// ?fakeroom (npm run dev only): a stand-in for the 8th Wall engine (window.XR8) that films a made-up room,
// so the room view (session-xr.ts in mode 'room') can be tried on a computer, where the real engine cannot
// track a room. It runs the app's pipeline module as the engine does: the camera status, onStart once its
// three.js scene exists, then every frame the camera's pose from a simulated hand, every module's onUpdate,
// the room as the camera picture, and the app's scene drawn over it.
//
// The room: a floor (wooden, with tracked points), a back wall 2.2 m ahead whose left half carries posters
// (tracked points) and whose right half is plain paint (none), plain side walls, and a desk 0.75 m high.
// The hit test finds FEATURE_POINT hits only on surfaces with points, missing 35 % of them, each about
// 1 cm off. Room tracking is LIMITED (INITIALIZING) for 1.5 s, then NORMAL.
//
// The phone starts where the app puts it (updateCameraProjectionMatrix), sways for 3 s while aimed at the
// posters, then is held still with a little tremor. Keys: arrows turn, W A S D walk, Q and E go down and up.
//
// ?fakeroom=stuck   the room is never tracked
// ?fakeroom=plain   no surface has tracked points (the page always floats)
// ?fakeroom=denied  the camera is refused
// ?fakeroom=nomobile  the engine says this is not a phone (no room tracking)
// ?fakeroom=engine  the engine fails just after the camera opens
// ?fakeroom=nomotion  motion access is refused
//
// window.__fakeXr for test scripts: pose(x, y, z, yawDeg, pitchDeg) holds the phone there (still, with the
// tremor); status(status, reason) sends a tracking status; virtual(true) replaces performance.now with a
// clock that moves 1/60 s per frame; step(n) runs n frames at once (with the virtual clock); configured and
// origin are what the app sent; hits counts the hit tests.
// Never part of the production build: main.ts loads it only when import.meta.env.DEV.

import * as THREE from 'three';
import type { Xr8, Xr8CameraStatus, Xr8HitResult, Xr8Module, Xr8Vector } from '../types/xr8';

const FRAME_MS = 1000 / 60;
const NORMAL_AFTER_S = 1.5;
const SWAY_S = 3;
const DROPOUT = 0.35;
const NOISE = 0.01;
/** The back wall's distance, and where the posters end (x < 0) and the plain paint starts. */
const BACK_WALL_Z = -2.2;
const SIDE_WALL_X = 1.6;
const DESK_HEIGHT = 0.75;
/** Aimed at the posters by default: turned this far left of straight at the back wall (degrees). */
const DEFAULT_YAW = 14;

interface FakeApi {
  pose(x: number, y: number, z: number, yawDeg?: number, pitchDeg?: number): void;
  status(status: string, reason?: string): void;
  virtual(on: boolean): void;
  step(frames: number): void;
  configured: unknown;
  origin: Xr8Vector | null;
  hits: { calls: number; found: number };
  frames: number;
}

declare global {
  interface Window {
    __fakeXr?: FakeApi;
  }
}

function seeded(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** A canvas picture for a surface: posters on a wall, or boards on the floor. */
function picture(kind: 'posters' | 'floor' | 'paint' | 'desk'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const g = canvas.getContext('2d');
  if (g) {
    const random = seeded(kind.length * 977);
    if (kind === 'posters') {
      g.fillStyle = '#d9d2c4';
      g.fillRect(0, 0, 512, 512);
      const colours = ['#2f5d8a', '#c4572e', '#e2b33c', '#3d7a5a', '#6b4a8a', '#1f1f24'];
      for (let i = 0; i < 9; i += 1) {
        const x = 20 + (i % 3) * 165 + random() * 20;
        const y = 30 + Math.floor(i / 3) * 160 + random() * 20;
        g.fillStyle = colours[i % colours.length];
        g.fillRect(x, y, 120, 130);
        g.fillStyle = 'rgba(255,255,255,0.85)';
        for (let line = 0; line < 5; line += 1) g.fillRect(x + 10, y + 70 + line * 11, 40 + random() * 60, 5);
        g.beginPath();
        g.arc(x + 60, y + 38, 22, 0, Math.PI * 2);
        g.fill();
      }
    } else if (kind === 'floor') {
      for (let i = 0; i < 16; i += 1) {
        g.fillStyle = `hsl(28, 35%, ${28 + random() * 10}%)`;
        g.fillRect(0, i * 32, 512, 31);
        g.fillStyle = 'rgba(0,0,0,0.25)';
        g.fillRect(random() * 512, i * 32, 2, 32);
      }
    } else if (kind === 'desk') {
      g.fillStyle = '#8a6a4a';
      g.fillRect(0, 0, 512, 512);
      g.fillStyle = '#f4f1ea';
      g.fillRect(140, 180, 120, 160);
      g.fillStyle = '#30343c';
      g.fillRect(300, 150, 150, 100);
    } else {
      g.fillStyle = '#e8e4dc';
      g.fillRect(0, 0, 512, 512);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The made-up room. Meshes with userData.points have tracked points for the hit test. */
function buildRoom(plain: boolean): { scene: THREE.Scene; surfaces: THREE.Mesh[] } {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xcfcac0);
  const surfaces: THREE.Mesh[] = [];
  const add = (geometry: THREE.BufferGeometry, kind: 'posters' | 'floor' | 'paint' | 'desk', points: boolean, place: (mesh: THREE.Mesh) => void): void => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ map: picture(kind) }));
    place(mesh);
    mesh.userData.points = points && !plain;
    mesh.updateMatrixWorld();
    scene.add(mesh);
    surfaces.push(mesh);
  };
  add(new THREE.PlaneGeometry(6, 6), 'floor', true, (m) => {
    m.rotation.x = -Math.PI / 2;
  });
  add(new THREE.PlaneGeometry(SIDE_WALL_X, 2.6), 'posters', true, (m) => m.position.set(-SIDE_WALL_X / 2, 1.3, BACK_WALL_Z));
  add(new THREE.PlaneGeometry(SIDE_WALL_X, 2.6), 'paint', false, (m) => m.position.set(SIDE_WALL_X / 2, 1.3, BACK_WALL_Z));
  add(new THREE.PlaneGeometry(4, 2.6), 'paint', false, (m) => {
    m.position.set(SIDE_WALL_X, 1.3, 0);
    m.rotation.y = -Math.PI / 2;
  });
  add(new THREE.PlaneGeometry(4, 2.6), 'paint', false, (m) => {
    m.position.set(-SIDE_WALL_X, 1.3, 0);
    m.rotation.y = Math.PI / 2;
  });
  // The desk against the back wall, on the left: its top has points, its front is plain.
  add(new THREE.PlaneGeometry(1.2, 0.6), 'desk', true, (m) => {
    m.rotation.x = -Math.PI / 2;
    m.position.set(-0.8, DESK_HEIGHT, BACK_WALL_Z + 0.3);
  });
  add(new THREE.PlaneGeometry(1.2, DESK_HEIGHT), 'paint', false, (m) => m.position.set(-0.8, DESK_HEIGHT / 2, BACK_WALL_Z + 0.6));
  return { scene, surfaces };
}

class FakeEngine {
  private readonly mode: string;
  private modules: Xr8Module[] = [];
  private running = false;
  private raf = 0;
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private room: { scene: THREE.Scene; surfaces: THREE.Mesh[] } | null = null;
  /** The phone as tracked (the camera picture is filmed from here; the app may draw from a smoothed copy). */
  private readonly phone = new THREE.PerspectiveCamera(63, 1, 0.01, 100);
  private readonly raycaster = new THREE.Raycaster();
  private readonly random = seeded(4242);
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private startedAt = 0;
  private normal = false;
  private statusForced = false;
  /** Where the phone starts (the app's origin), and a pose a test or the keyboard holds it at. */
  private readonly base = new THREE.Vector3(0, 1.4, 0);
  private yaw = DEFAULT_YAW;
  private pitch = 0;
  private held = false;
  private virtualMs: number | null = null;
  private readonly realNow = performance.now.bind(performance);
  readonly api: FakeApi;

  constructor(mode: string) {
    this.mode = mode;
    const engine = this;
    this.api = {
      pose: (x, y, z, yawDeg = 0, pitchDeg = 0) => {
        this.base.set(x, y, z);
        this.yaw = yawDeg;
        this.pitch = pitchDeg;
        this.held = true;
      },
      status: (status, reason) => {
        this.statusForced = true;
        this.sendStatus(status, reason);
      },
      virtual: (on) => {
        if (on && this.virtualMs === null) {
          this.virtualMs = this.realNow();
          performance.now = () => this.virtualMs ?? this.realNow();
        } else if (!on && this.virtualMs !== null) {
          this.virtualMs = null;
          performance.now = this.realNow;
        }
      },
      step: (frames) => {
        for (let i = 0; i < frames && this.running; i += 1) this.frame();
      },
      configured: null,
      origin: null,
      hits: { calls: 0, found: 0 },
      get frames() {
        return engine.frameCount;
      },
    };
    window.addEventListener('keydown', this.handleKey);
  }

  frameCount = 0;

  /** Seconds since run() on the fake's clock. */
  private seconds(): number {
    return (performance.now() - this.startedAt) / 1000;
  }

  readonly xr: Xr8 = {
    loadChunk: () => Promise.resolve(),
    addCameraPipelineModule: (module) => {
      this.modules.push(module);
    },
    addCameraPipelineModules: (modules) => {
      this.modules.push(...modules);
    },
    clearCameraPipelineModules: () => {
      this.modules = [];
    },
    run: ({ canvas }) => {
      this.canvas = canvas;
      this.running = true;
      void this.begin([...this.modules]);
    },
    stop: () => {
      this.running = false;
      window.cancelAnimationFrame(this.raf);
      this.raf = 0;
    },
    XrController: {
      pipelineModule: () => ({ name: 'reality' }),
      configure: (options) => {
        this.api.configured = JSON.parse(JSON.stringify(options));
      },
      hitTest: (x, y) => this.hitTest(x, y),
      updateCameraProjectionMatrix: ({ origin }) => {
        if (!origin) return;
        this.api.origin = { x: origin.x, y: origin.y, z: origin.z };
        if (!this.held) this.base.set(origin.x, origin.y, origin.z);
      },
    },
    GlTextureRenderer: { pipelineModule: () => ({ name: 'gltexturerenderer' }) },
    Threejs: {
      pipelineModule: () => ({ name: 'threejsrenderer' }),
      xrScene: () => {
        if (!this.scene || !this.camera || !this.renderer) throw new Error('[fakeroom] no scene yet');
        return { scene: this.scene, camera: this.camera, renderer: this.renderer };
      },
    },
    XrConfig: {
      device: () => ({ MOBILE: 'mobile', MOBILE_AND_HEADSETS: 'mobile-and-headsets', ANY: 'any' }),
      camera: () => ({ FRONT: 'front', BACK: 'back', ANY: 'any' }),
    },
    XrDevice: {
      isDeviceBrowserCompatible: () => this.mode !== 'nomobile',
    },
  };

  private async begin(modules: Xr8Module[]): Promise<void> {
    const wait = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));
    const camera = (status: Xr8CameraStatus): void => modules.forEach((module) => module.onCameraStatusChange?.(status));
    await wait(0);
    if (!this.running) return;
    camera({ status: 'requesting' });
    await wait(300); // a real camera takes a moment
    if (!this.running) return;
    if (this.mode === 'denied') {
      camera({ status: 'failed', reason: 'DENY_CAMERA' });
      return;
    }
    camera({ status: 'hasStream' });
    if (this.mode === 'engine') {
      await wait(200);
      modules.forEach((module) => module.onException?.(new Error('simulated engine failure (?fakeroom=engine)')));
      return;
    }
    const canvas = this.canvas;
    if (!canvas || !this.running) return;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(63, canvas.width / Math.max(1, canvas.height), 0.01, 1000);
    this.room = buildRoom(this.mode === 'plain');
    this.modules = modules;
    this.startedAt = performance.now();
    this.normal = false;
    this.statusForced = false;
    modules.forEach((module) => module.onStart?.({ canvas }));
    this.sendStatus('LIMITED', 'INITIALIZING');
    const tick = (): void => {
      if (!this.running) return;
      this.frame();
      this.raf = window.requestAnimationFrame(tick);
    };
    this.raf = window.requestAnimationFrame(tick);
  }

  private sendStatus(status: string, reason?: string): void {
    this.normal = status === 'NORMAL';
    const detail = reason ? { status, reason } : { status };
    for (const module of this.modules) {
      for (const listener of module.listeners ?? []) {
        if (listener.event === 'reality.trackingstatus') listener.process({ name: 'reality.trackingstatus', detail });
      }
    }
  }

  /** One frame: the phone's pose, the modules' updates, then the room and the app's scene. */
  private frame(): void {
    const { renderer, scene, camera, room, canvas } = this;
    if (!renderer || !scene || !camera || !room || !canvas) return;
    if (this.virtualMs !== null) this.virtualMs += FRAME_MS;
    this.frameCount += 1;
    const t = this.seconds();
    if (!this.normal && !this.statusForced && this.mode !== 'stuck' && t >= NORMAL_AFTER_S) this.sendStatus('NORMAL');

    // The canvas follows the window (the app sizes it); the camera's shape follows the canvas.
    const width = canvas.width;
    const height = Math.max(1, canvas.height);
    const size = renderer.getSize(new THREE.Vector2());
    if (size.x !== width || size.y !== height) renderer.setSize(width, height, false);
    camera.aspect = this.phone.aspect = width / height;
    camera.updateProjectionMatrix();
    this.phone.updateProjectionMatrix();

    this.placePhone(t);
    camera.position.copy(this.phone.position);
    camera.quaternion.copy(this.phone.quaternion);
    camera.updateMatrixWorld();

    for (const module of this.modules) module.onUpdate?.({});

    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(room.scene, this.phone);
    renderer.clearDepth();
    renderer.render(scene, camera);
  }

  /** The simulated hand: sways for 3 s, then holds still with a 1.5 mm, 0.3 degree tremor. */
  private placePhone(t: number): void {
    const sway = this.held ? 0 : Math.max(0, 1 - t / SWAY_S);
    const wave = (f: number, phase: number): number => Math.sin(2 * Math.PI * f * t + phase);
    const tremor = (amount: number, phase: number): number => amount * (0.6 * wave(5.3, phase) + 0.4 * wave(8.1, phase * 2));
    this.phone.position.set(
      this.base.x + 0.08 * sway * wave(0.45, 0) + tremor(0.0015, 0),
      this.base.y + 0.04 * sway * wave(0.6, 1) + tremor(0.0015, 1),
      this.base.z + tremor(0.0015, 2),
    );
    const yaw = this.yaw + 10 * sway * wave(0.35, 0.5) + tremor(0.3, 3);
    const pitch = this.pitch + 6 * sway * wave(0.5, 2) + tremor(0.3, 4);
    this.phone.quaternion.setFromEuler(this.euler.set(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0, 'YXZ'));
    this.phone.updateMatrixWorld();
  }

  private hitTest(x: number, y: number): Xr8HitResult[] {
    this.api.hits.calls += 1;
    if (!this.room || !this.normal) return [];
    this.raycaster.setFromCamera(new THREE.Vector2(2 * x - 1, 1 - 2 * y), this.phone);
    const first = this.raycaster.intersectObjects(this.room.surfaces, false)[0];
    if (!first || !first.object.userData.points || this.random() < DROPOUT) return [];
    this.api.hits.found += 1;
    const noise = (): number => (this.random() * 2 - 1) * NOISE * 1.7; // about NOISE standard deviation
    const p = first.point;
    return [
      {
        type: 'FEATURE_POINT',
        position: { x: p.x + noise(), y: p.y + noise(), z: p.z + noise() },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        distance: first.distance,
      },
    ];
  }

  private readonly handleKey = (event: KeyboardEvent): void => {
    const turn = 3;
    const stepSize = 0.05;
    const heading = THREE.MathUtils.degToRad(this.yaw);
    const ahead = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading));
    const right = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const moves: Record<string, () => void> = {
      ArrowLeft: () => (this.yaw += turn),
      ArrowRight: () => (this.yaw -= turn),
      ArrowUp: () => (this.pitch = Math.min(85, this.pitch + turn)),
      ArrowDown: () => (this.pitch = Math.max(-85, this.pitch - turn)),
      w: () => this.base.addScaledVector(ahead, stepSize),
      s: () => this.base.addScaledVector(ahead, -stepSize),
      a: () => this.base.addScaledVector(right, -stepSize),
      d: () => this.base.addScaledVector(right, stepSize),
      q: () => (this.base.y -= stepSize),
      e: () => (this.base.y += stepSize),
    };
    const move = moves[event.key];
    if (!move) return;
    this.held = true;
    move();
  };
}

export function installFakeXr(mode: string): void {
  const engine = new FakeEngine(mode);
  window.XR8 = engine.xr;
  window.__fakeXr = engine.api;
  if (mode === 'nomotion') {
    // As an iPhone does when the reader taps "Don't Allow".
    const scope = globalThis as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } };
    if (scope.DeviceMotionEvent) scope.DeviceMotionEvent.requestPermission = () => Promise.resolve('denied');
  }
  console.info(`[fakeroom] simulated engine and room installed${mode ? ` (${mode})` : ''}`);
}
