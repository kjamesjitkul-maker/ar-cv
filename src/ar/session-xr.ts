// The AR view on the 8th Wall engine, the default since 17 Dec 2026. James, after the copy was frozen on
// the screen: "Make it act like a cool floating CV on top of the screen where if they get closer it stays
// at the same size or they can zoom by hand BUT make it so that it's not shaky."
//
// Why this engine: MindAR (session.ts) works out where the CV is from each camera picture on its own, so
// every frame's guess is a little off and the copy shook; the only cure it left was freezing the copy on
// the screen, which is no longer AR. Phone AR that stays put (ARKit, ARCore) tracks the room itself, from
// the camera picture and the motion sensors together. The 8th Wall engine does that in the browser, on
// iPhone and Android, and has been free since January 2026 (vite.config.ts ships its licence as
// xr/LICENSE.txt, and the landing card credits it as the licence asks). Its image tracking runs inside that room tracking: the CV
// is found in the room, its place there is fixed (world-hold.ts), and the engine moves the camera round
// it as the phone moves. A trembling hand no longer moves the copy, walking closer makes it bigger, a
// pinch resizes it, and it stays when the CV leaves the camera.
//
// Without room tracking (a computer, motion access refused, or ?world=0) the engine still tracks the CV,
// and the copy follows it smoothly and fades out when it is lost, as in the MindAR view.
//
// The room view (mode 'room', 19 Dec 2026) is for a reader without the printed CV: the engine tracks only
// the room, a faint page follows where the phone points, on a wall or floating (room-place.ts), and the
// copy peels off it once placed, then stays in the room like the CV view's copy. A long press on the copy
// picks it up to move it (hold-drag.ts). Everything in that mode is behind `this.room`; the CV view makes
// exactly the same calls as before. In both modes a long press the map takes itself (a website window,
// MapModule.lift) moves only that part (carry.ts); in the room view that comes before moving the copy.

import * as THREE from 'three';
import targetJson from '../assets/xr/cv.json';
import luminanceUrl from '../assets/xr/cv_luminance.png?url';
import { config, debug } from '../config';
import type { MapModule } from '../stage/map-contract';
import { DragTurn } from '../stage/drag';
import { PinchZoom } from '../stage/pinch';
import { GhostPage } from '../stage/ghost-page';
import { HoldDrag } from '../stage/hold-drag';
import { MapCarry } from '../stage/carry';
import { addDebugHelpers, addLights, mapSpaceForAnchor } from '../stage/space';
import { TapDetector } from '../stage/tap';
import type { Xr8, Xr8CameraStatus, Xr8ImageDetail, Xr8Module, Xr8TrackingStatus } from '../types/xr8';
import { CameraSteady } from './camera-steady';
import { RoomPlacer, type HitPoint } from './room-place';
import { ArStartError, type ArEvents, type ArView, type PlaceUi } from './types';
import { WorldHold } from './world-hold';

let engineRequest: Promise<Xr8> | null = null;

/**
 * Loads the engine (xr.js, about 1 MB) and its room tracking part (xr-slam.js, about 5.5 MB) once. They
 * are served next to the page from xr/ (vite.config.ts), as the engine loads its parts from beside itself.
 */
export function loadEngine(): Promise<Xr8> {
  if (!engineRequest) {
    const request = fetchEngine();
    request.catch(() => {
      if (engineRequest === request) engineRequest = null; // let a later attempt retry
    });
    engineRequest = request;
  }
  return engineRequest;
}

async function fetchEngine(): Promise<Xr8> {
  const xr =
    window.XR8 ??
    (await new Promise<Xr8>((resolve, reject) => {
      const script = document.createElement('script');
      const done = (): void => {
        window.removeEventListener('xrloaded', loaded);
        script.removeEventListener('error', failed);
      };
      const loaded = (): void => {
        done();
        if (window.XR8) resolve(window.XR8);
        else reject(new Error('The AR engine loaded but did not start.'));
      };
      const failed = (): void => {
        done();
        script.remove();
        reject(new Error('The AR engine did not load.'));
      };
      window.addEventListener('xrloaded', loaded);
      script.addEventListener('error', failed);
      script.src = new URL('xr/xr.js', document.baseURI).href;
      script.async = true;
      document.head.append(script);
    }));
  await xr.loadChunk('slam'); // room tracking and image targets both live in this part
  return xr;
}

/** The tracking image: the CV page as the engine's image target tool cropped it (3 : 4, the page's full width). */
function imageTarget(): { imagePath: string; name: string; type: string; properties: Record<string, unknown> } {
  return { ...targetJson, imagePath: new URL(luminanceUrl, document.baseURI).href };
}

/**
 * The CV's centre on the tracking image, as a share of the image's height from its centre, upwards. The
 * tool cuts 3 : 4 out of the middle of the A4 page, so this is almost 0; it keeps the copy honest if a
 * crop ever moves.
 */
const PAGE_CENTRE_OFFSET = (() => {
  const p = targetJson.properties;
  const cropMiddle = p.top + p.height / 2;
  return (cropMiddle - p.originalHeight / 2) / p.height;
})();

export interface XrOptions {
  /** The reader allowed the motion sensors (askMotion), so room tracking can run on a phone. */
  motion: boolean;
  /** 'cv' (the default): the copy comes out of the printed CV. 'room': no CV, the reader places it in the room. */
  mode?: 'cv' | 'room';
}

/** The room view tells the app how near it is to placing itself at most this often (s)... */
const PROGRESS_EVERY = 0.1;
/** ...and only when it has changed by this much. */
const PROGRESS_STEP = 0.02;

export class XrSession implements ArView {
  private readonly container: HTMLElement;
  private readonly events: ArEvents;
  private readonly options: XrOptions;
  private xr: Xr8 | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private renderer_: THREE.WebGLRenderer | null = null;
  private stream: MediaStream | null = null;

  /** The CV's place, as shown: in the room with room tracking, in front of the camera without. */
  private readonly display = new THREE.Group();
  /** Map space: origin at the CV's centre, +Y out of the page, 1 unit = the page's width. */
  private readonly space = mapSpaceForAnchor();
  /** Sizes the map about the page's centre: config.mapScale, then the reader's pinch. */
  private readonly sizer = new THREE.Group();
  private readonly debugGroup: THREE.Group | null = null;
  private readonly sizedDebug: THREE.Group | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private hold: WorldHold;
  /** Smooths the camera with room tracking (config.cameraSteady), or null when that is off. */
  private readonly cameraSteady = config.cameraSteady ? new CameraSteady(config.cameraSteady) : null;
  private tap: TapDetector | null = null;
  private pinch: PinchZoom | null = null;
  private dragTurn: DragTurn | null = null;
  private map: MapModule | null = null;

  // The room view (mode 'room').
  private readonly room: boolean;
  private readonly placer = new RoomPlacer(config.room);
  /** The faint page on the anchor, or null in the CV view. */
  private readonly ghost: GhostPage | null = null;
  private holdDrag: HoldDrag | null = null;
  /** A long press on a part of the map (a website window) that the map moves itself. */
  private carry: MapCarry | null = null;
  /** Where the finger holding the copy is (normalised device coordinates), or null when nothing is held. */
  private finger: THREE.Vector2 | null = null;
  /** The anchor's place on the screen minus the finger's, as the copy was picked up. */
  private readonly grabOffset = new THREE.Vector2();
  private readonly dragPoint = new THREE.Vector2();
  /** The copy grows a little while it is held (config.room.grabPop); 1 otherwise and in the CV view. */
  private pop = 1;
  private lastUi: PlaceUi | null = null;
  private lastProgress = 0;
  private lastProgressAt = -Infinity;
  /** ?debug: the hit tests' time per frame that had any, smoothed (ms). */
  private hitMs = 0;
  private hitThisFrame = 0;

  /** Room tracking is on. */
  private world = false;
  private running = false;
  private stopped = false;
  /** The CV is in view right now. */
  private seen = false;
  private shown = false;
  private everShown = false;
  private lostTimer = 0;
  /** With room tracking: since when the room has been tracked poorly while the CV is out of view (s), or -1. */
  private poorSince = -1;
  private roomStatus = '';
  private lastFrame: number | null = null;
  private time = 0;
  private zoomTarget = config.mapScale;
  private zoomShown = config.mapScale;
  private settleStart: (() => void) | null = null;
  private failStart: ((error: Error) => void) | null = null;
  private watchdog = 0;

  // Scratch objects, so a sighting allocates nothing
  private readonly seenPosition = new THREE.Vector3();
  private readonly seenQuaternion = new THREE.Quaternion();
  private readonly up = new THREE.Vector3();
  private readonly projected = new THREE.Vector3();

  constructor(container: HTMLElement, events: ArEvents, options: XrOptions) {
    this.container = container;
    this.events = events;
    this.options = options;
    this.room = options.mode === 'room';
    this.hold = new WorldHold(config.anchor, true);
    if (this.room) {
      this.ghost = new GhostPage(config.room.ghostRate);
      this.display.add(this.ghost.group);
    }
    this.display.visible = false;
    this.sizer.scale.setScalar(this.zoomShown);
    this.space.add(this.sizer);
    addLights(this.space);
    if (debug) {
      this.debugGroup = new THREE.Group();
      this.sizedDebug = new THREE.Group();
      addDebugHelpers(this.debugGroup, this.sizedDebug);
      this.space.add(this.debugGroup);
      this.sizer.add(this.sizedDebug);
    }
    this.display.add(this.space);
    // npm run dev only: lets a test script read the view's state (window.__arView).
    if (import.meta.env.DEV) (window as unknown as { __arView?: XrSession }).__arView = this;
  }

  get renderer(): THREE.WebGLRenderer | null {
    return this.renderer_;
  }

  get tracking(): boolean {
    return this.room ? this.world && this.roomStatus.startsWith('NORMAL') : this.seen;
  }

  get showing(): boolean {
    return this.shown;
  }

  get steadyState(): string {
    const room = this.world ? `room ${this.roomStatus || '?'}` : 'no room';
    if (this.room) {
      const p = this.placer;
      const eye = this.camera ? this.camera.position.y.toFixed(2) : '?';
      return `${p.state} ${p.surface}, ${room}, eye y ${eye}, d ${p.distance.toFixed(2)}, hit ${this.hitMs.toFixed(1)} ms`;
    }
    return `${this.hold.state}, ${room}`;
  }

  /** The room view's state for the app; undefined in the CV view. */
  get placeState(): PlaceUi | undefined {
    if (!this.room) return undefined;
    const state = this.placer.state;
    return state === 'placed' && !this.shown ? 'lost' : state;
  }

  get mapScale(): number {
    return this.zoomShown;
  }

  get cameraSize(): string {
    const settings = this.stream?.getVideoTracks()[0]?.getSettings();
    return settings?.width && settings.height ? `${settings.width}x${settings.height}` : '';
  }

  attach(map: MapModule): void {
    this.map = map;
    this.sizer.add(map.root);
    if (this.shown) {
      map.show(true); // the CV was found before the map was ready
      this.everShown = true;
    }
  }

  async start(): Promise<void> {
    const media = navigator.mediaDevices as MediaDevices | undefined;
    if (!window.isSecureContext || !media || typeof media.getUserMedia !== 'function') {
      throw new ArStartError('unsupported', 'This browser cannot open the camera on this page.');
    }
    let xr: Xr8;
    try {
      xr = await loadEngine();
    } catch (error) {
      throw new ArStartError('engine', error instanceof Error ? error.message : String(error));
    }
    if (this.stopped) throw new DOMException('The AR view was closed.', 'AbortError');
    this.xr = xr;

    // The engine's three.js module builds its scene with whatever three.js it finds here.
    window.THREE = { ...THREE };

    const mobile = xr.XrDevice.isDeviceBrowserCompatible({ allowedDevices: xr.XrConfig.device().MOBILE });
    this.world = config.worldTracking && mobile && this.options.motion;
    if (this.room && !this.world) throw new ArStartError('no-room', 'Room tracking cannot run on this device.');
    this.hold = this.room ? this.placer.hold : new WorldHold(config.anchor, !this.world);
    if (this.room) {
      // No image targets: the engine keeps the last list between runs, so an empty one unloads the CV.
      // World points keep the tracked points for the hit tests (the engine turns them off again as it stops).
      xr.XrController.configure({ imageTargetData: [], disableWorldTracking: false, scale: 'responsive', enableWorldPoints: true });
    } else {
      xr.XrController.configure({
        imageTargetData: [imageTarget()],
        disableWorldTracking: !this.world,
        scale: 'responsive',
      });
    }

    const canvas = document.createElement('canvas');
    canvas.className = 'stage-canvas xr-canvas';
    this.canvas = canvas;
    this.sizeCanvas();
    this.container.append(canvas);
    window.addEventListener('resize', this.sizeCanvas);

    const started = new Promise<void>((resolve, reject) => {
      this.settleStart = resolve;
      this.failStart = reject;
    });
    started.catch(() => {}); // a late failure after start() settled must not be reported as unhandled

    xr.clearCameraPipelineModules();
    xr.addCameraPipelineModules([
      xr.XrController.pipelineModule(),
      xr.GlTextureRenderer.pipelineModule(), // the camera picture, drawn under the scene
      xr.Threejs.pipelineModule(),
      this.module(),
    ]);
    try {
      xr.run({
        canvas,
        allowedDevices: xr.XrConfig.device().ANY,
        cameraConfig: { direction: xr.XrConfig.camera().BACK },
      });
      this.running = true;
      await started;
    } catch (error) {
      this.stop();
      throw error instanceof ArStartError
        ? error
        : new ArStartError('engine', `The AR engine did not start: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      window.clearTimeout(this.watchdog);
      this.settleStart = null;
      this.failStart = null;
    }
    if (this.stopped) return;
    this.tap = new TapDetector(this.container, this.handleTap);
    this.pinch = new PinchZoom(this.container, this.handleZoom);
    this.dragTurn = new DragTurn(this.container, this.handleDrag, this.handleDragStart);
    this.carry = new MapCarry(this.container);
    this.holdDrag = new HoldDrag(
      this.container,
      { onHold: this.handleHold, onMove: this.handleHoldMove, onDrop: this.handleDrop },
      config.tap,
    );
  }

  /** The room view: places the copy where the faint page is ("Place here"). */
  place(): void {
    if (this.stopped || !this.room || !this.placer.place()) return;
    this.show(true);
    this.emitPlace();
  }

  /** The room view: the copy folds away and the faint page follows the phone again ("Move"). */
  move(): void {
    if (this.stopped || !this.room || this.placer.state !== 'placed') return;
    this.map?.focus(null); // a section brought close goes back first
    this.placer.move();
    this.hide();
    this.emitPlace();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    window.clearTimeout(this.lostTimer);
    window.clearTimeout(this.watchdog);
    window.removeEventListener('resize', this.sizeCanvas);
    this.failStart?.(new DOMException('The AR view was closed.', 'AbortError'));
    this.tap?.dispose();
    this.tap = null;
    this.pinch?.dispose();
    this.pinch = null;
    this.dragTurn?.dispose();
    this.dragTurn = null;
    this.holdDrag?.dispose();
    this.holdDrag = null;
    this.carry = null;
    this.finger = null;
    this.ghost?.dispose();
    if (this.xr && this.running) {
      try {
        this.xr.stop();
      } catch (error) {
        console.warn('[AR] stop', error);
      }
      this.xr.clearCameraPipelineModules();
    }
    this.running = false;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.map?.dispose();
    this.map = null;
    this.display.removeFromParent();
    if (this.renderer_) {
      this.renderer_.dispose();
      this.renderer_.forceContextLoss(); // iOS allows only a few WebGL contexts per page
      this.renderer_ = null;
    }
    this.container.replaceChildren();
  }

  // --- internals ---

  private readonly sizeCanvas = (): void => {
    if (!this.canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, config.maxPixelRatio);
    this.canvas.width = Math.round(window.innerWidth * ratio);
    this.canvas.height = Math.round(window.innerHeight * ratio);
  };

  /** Our part of the engine's pipeline: runs after its tracking and three.js parts every frame. */
  private module(): Xr8Module {
    return {
      name: 'ar-cv',
      onStart: () => this.handleStart(),
      onUpdate: () => this.frame(),
      onCameraStatusChange: (status) => this.handleCameraStatus(status),
      onException: (error) => {
        console.error('[AR] engine', error);
        this.failStart?.(new ArStartError('engine', `The AR engine stopped: ${String((error as Error)?.message ?? error)}`));
      },
      listeners: this.room
        ? [{ event: 'reality.trackingstatus', process: ({ detail }) => this.handleRoomStatus(detail as Xr8TrackingStatus) }]
        : [
            { event: 'reality.imagefound', process: ({ detail }) => this.handleImage(detail as Xr8ImageDetail, true) },
            { event: 'reality.imageupdated', process: ({ detail }) => this.handleImage(detail as Xr8ImageDetail, false) },
            { event: 'reality.imagelost', process: () => this.handleImageLost() },
            { event: 'reality.trackingstatus', process: ({ detail }) => this.handleRoomStatus(detail as Xr8TrackingStatus) },
          ],
    };
  }

  private handleStart(): void {
    if (!this.xr) return;
    const { scene, camera, renderer } = this.xr.Threejs.xrScene();
    this.camera = camera;
    this.renderer_ = renderer;
    scene.add(this.display);
    if (this.room) {
      // The room's units: with scale 'responsive' the engine makes the camera's starting height this many
      // units, so with the phone about 1.4 m above the floor (a reader standing) a unit is about a metre.
      // The engine's three.js part sends the camera's place again as it attaches; it is this one by then.
      camera.position.set(0, config.room.eyeHeight, 0);
      camera.updateMatrixWorld();
      this.xr.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
    }
    this.settleStart?.();
  }

  private handleCameraStatus({ status, reason, stream }: Xr8CameraStatus): void {
    if (status === 'hasStream') {
      if (stream) {
        this.stream = stream;
        for (const track of stream.getVideoTracks()) {
          // 'ended' fires only when the system ends the track, not when it is stopped on purpose.
          track.addEventListener('ended', () => {
            if (!this.stopped) this.events.onCameraEnded();
          });
        }
      }
      this.events.onCameraOpen();
      window.clearTimeout(this.watchdog);
      this.watchdog = window.setTimeout(
        () => this.failStart?.(new ArStartError('engine', `tracking had not started after ${config.startTimeoutMs / 1000} s`)),
        config.startTimeoutMs,
      );
    } else if (status === 'failed') {
      const denied = reason === 'DENY_CAMERA';
      this.failStart?.(
        new ArStartError(
          denied ? 'denied' : 'no-camera',
          denied ? 'Camera access was not allowed.' : `The camera could not be opened (${reason ?? 'unknown error'}).`,
        ),
      );
    }
  }

  private handleImage(detail: Xr8ImageDetail, found: boolean): void {
    if (this.stopped) return;
    const width = detail.scale * (detail.scaledWidth ?? 1);
    const height = detail.scale * (detail.scaledHeight ?? 4 / 3);
    this.seenQuaternion.set(detail.rotation.x, detail.rotation.y, detail.rotation.z, detail.rotation.w);
    // The image's centre, moved to the page's centre (the tracked crop sits almost exactly in the middle).
    this.up.set(0, 1, 0).applyQuaternion(this.seenQuaternion);
    this.seenPosition.set(detail.position.x, detail.position.y, detail.position.z);
    this.seenPosition.addScaledVector(this.up, -PAGE_CENTRE_OFFSET * height);
    if (found && !this.seen) this.hold.restart();
    this.seen = true;
    this.poorSince = -1;
    this.hold.sighting(this.seenPosition, this.seenQuaternion, width, this.time);
    window.clearTimeout(this.lostTimer);
    this.lostTimer = 0;
    if (!this.shown) this.show();
  }

  private handleImageLost(): void {
    this.seen = false;
    if (this.world) return; // the room tracking keeps the copy in its place
    window.clearTimeout(this.lostTimer);
    this.lostTimer = window.setTimeout(() => {
      this.lostTimer = 0;
      this.hide();
    }, config.lostHoldMs);
  }

  private handleRoomStatus(detail: Xr8TrackingStatus): void {
    this.roomStatus = detail.reason ? `${detail.status} ${detail.reason}` : detail.status;
    if (this.room) this.placer.setTracked(detail.status === 'NORMAL');
    if (detail.status === 'NORMAL') {
      this.poorSince = -1;
      if (!this.shown && this.hold.ready && this.world && (!this.room || this.placer.state === 'placed')) this.show();
    } else if (this.poorSince < 0) {
      this.poorSince = this.time;
    }
  }

  /** first: play the full peel (the room view replays it at each placing); by default only the first time. */
  private show(first = !this.everShown): void {
    this.shown = true;
    this.display.visible = true;
    if (this.map) {
      this.map.show(first);
      this.everShown = true;
    }
    this.events.onFound();
  }

  private hide(): void {
    if (!this.shown) return;
    this.shown = false;
    this.map?.hide();
    this.events.onLost();
  }

  private readonly handleTap = (ndc: THREE.Vector2): void => {
    if (this.room && this.placer.state === 'aim') {
      this.place(); // a tap while aiming places the copy, like "Place here"
      return;
    }
    if (!this.map || !this.camera || (!this.shown && !this.map.holding)) {
      this.events.onTap(null);
      return;
    }
    this.raycaster.setFromCamera(ndc, this.camera);
    this.events.onTap(this.map.pick(this.raycaster));
  };

  /** Pinch: the copy grows or shrinks about the page's centre. */
  private readonly handleZoom = (factor: number): void => {
    if (!this.shown) return;
    this.zoomTarget = THREE.MathUtils.clamp(this.zoomTarget * factor, config.zoom.min, config.zoom.max);
    this.events.onZoom();
  };

  /** A drag starts: tell the map where, so it can scroll the page under the finger. */
  private readonly handleDragStart = (ndc: THREE.Vector2): void => {
    if (this.finger || this.carry?.active || !this.map?.press || !this.camera || !this.shown) return;
    this.raycaster.setFromCamera(ndc, this.camera);
    this.map.press(this.raycaster);
  };

  private readonly handleDrag = (dx: number, dy: number, done: boolean): void => {
    if (this.finger || this.carry?.active) return; // something is being moved, not turned
    if (!this.map?.drag) return;
    if (!this.shown && !done) return;
    this.map.drag(dx, dy, done);
    if (!done) this.events.onDrag();
  };

  private frame(): void {
    if (this.stopped || !this.camera) return;
    const seconds = performance.now() / 1000;
    const dt = this.lastFrame === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastFrame));
    this.lastFrame = seconds;
    this.time += dt;
    if (this.room) this.roomFrame(dt); // from the camera as the engine reports it, before it is smoothed

    // With room tracking, the copy stays while the CV is out of view, unless the room itself has been
    // tracked poorly for a while (then the copy could drift, so it fades out until things recover).
    if (this.world && this.shown && !this.seen && this.poorSince >= 0 && this.time - this.poorSince > config.poorRoomMs / 1000) {
      this.hide();
    }

    const helpers = this.room ? this.hold.ready : this.seen;
    if (this.debugGroup) this.debugGroup.visible = helpers;
    if (this.sizedDebug) this.sizedDebug.visible = helpers;
    this.updateZoom(dt);
    this.hold.step(dt);
    if (this.hold.ready) {
      this.display.position.copy(this.hold.position);
      this.display.quaternion.copy(this.hold.quaternion);
      this.display.scale.setScalar(this.hold.width);
    }
    if (this.room) this.display.visible = this.hold.ready;
    this.steadyCamera(dt);
    this.carry?.step(this.map, this.camera);
    this.map?.update({ dt, time: this.time, camera: this.camera, scale: this.zoomShown });
  }

  /**
   * With room tracking: draws from a smoothed camera (camera-steady.ts). The engine has just set the camera
   * from its own estimate for this frame (its three.js part runs before this one), and sets it again next
   * frame, so this changes only what is drawn and what a tap hits, never the tracking.
   */
  private steadyCamera(dt: number): void {
    if (!this.cameraSteady || !this.camera) return;
    if (!this.world || !this.hold.ready || (this.room && this.placer.state !== 'placed')) {
      // Nothing shown yet, the copy follows the CV, or the room view's page follows the phone: draw as the
      // engine says, so the page sits where it was worked out from.
      this.cameraSteady.reset();
      return;
    }
    this.cameraSteady.update(this.camera.position, this.camera.quaternion, this.hold.width, dt);
    this.camera.position.copy(this.cameraSteady.position);
    this.camera.quaternion.copy(this.cameraSteady.quaternion);
    this.camera.updateMatrixWorld();
  }

  private updateZoom(dt: number): void {
    const k = 1 - Math.exp(-config.zoom.followRate * dt);
    if (this.zoomShown !== this.zoomTarget) {
      this.zoomShown += (this.zoomTarget - this.zoomShown) * k;
      if (Math.abs(this.zoomTarget - this.zoomShown) < this.zoomTarget * 1e-4) this.zoomShown = this.zoomTarget;
    }
    if (this.room) {
      const pop = this.finger ? config.room.grabPop : 1;
      this.pop += (pop - this.pop) * k;
      if (Math.abs(pop - this.pop) < 1e-4) this.pop = pop;
    }
    this.sizer.scale.setScalar(this.zoomShown * this.pop);
  }

  // --- the room view ---

  /** One frame of the room view: aim or drag the page, show the copy once placed, fade the faint page. */
  private roomFrame(dt: number): void {
    const camera = this.camera;
    if (!camera) return;
    camera.updateMatrixWorld();
    const placer = this.placer;
    const hit = this.xr ? this.hitAt : null;
    this.hitThisFrame = 0;
    if (placer.state === 'drag') {
      if (this.finger) {
        this.dragPoint.addVectors(this.finger, this.grabOffset);
        this.raycaster.setFromCamera(this.dragPoint, camera);
        placer.dragTo(this.time, this.raycaster.ray, (this.dragPoint.x + 1) / 2, (1 - this.dragPoint.y) / 2, hit);
      }
    } else if (placer.update(this.time, dt, camera.position, camera.quaternion, hit) === 'placed') {
      this.show(true);
    }
    if (this.hitThisFrame > 0) this.hitMs += (this.hitThisFrame - this.hitMs) * 0.2;

    // Placed, hidden while the room was tracked poorly, and tracked well again (also after a drag).
    if (placer.state === 'placed' && !this.shown && this.poorSince < 0 && this.roomStatus.startsWith('NORMAL')) this.show();

    const s = config.room;
    let ghost = 0;
    if (placer.state === 'aim' || placer.state === 'drag') ghost = 1;
    else if (placer.state === 'placed' && this.shown) ghost = this.time - placer.since < s.ghostDelay ? 1 : s.ghostPlaced;
    this.ghost?.update(ghost, dt);
    this.emitPlace();
  }

  /** The engine's hit test for tracked points, timed for ?debug. */
  private readonly hitAt = (x: number, y: number): readonly HitPoint[] => {
    if (!this.xr) return [];
    const start = performance.now();
    const hits = this.xr.XrController.hitTest(x, y, ['FEATURE_POINT']);
    this.hitThisFrame += performance.now() - start;
    return hits;
  };

  /** Tells the app the room view's state when it changes, and the placing progress at most 10 times a second. */
  private emitPlace(): void {
    const state = this.placeState ?? 'wait';
    if (state !== this.lastUi) {
      this.lastUi = state;
      this.events.onPlace(state);
    }
    const progress = this.placer.progress;
    const due = this.time - this.lastProgressAt >= PROGRESS_EVERY && Math.abs(progress - this.lastProgress) >= PROGRESS_STEP;
    const edge = progress !== this.lastProgress && (progress === 0 || progress === 1);
    if (due || edge) {
      this.lastProgress = progress;
      this.lastProgressAt = this.time;
      this.events.onPlaceProgress(progress);
    }
  }

  /**
   * A long press: the map picks up what is under it if it can (a website window); otherwise, in the room
   * view, it picks the whole copy up if the press is on it, it is placed and showing, and no section is up close.
   */
  private readonly handleHold = (x: number, y: number): boolean => {
    const camera = this.camera;
    if (this.shown && this.carry?.hold(this.map, camera, x, y)) return true;
    if (!this.room || !this.map || !camera || this.placer.state !== 'placed' || !this.shown || this.map.holding) return false;
    const ndc = this.toNdc(x, y, new THREE.Vector2());
    this.raycaster.setFromCamera(ndc, camera);
    const onCopy = this.map.grab ? this.map.grab(this.raycaster) : this.map.pick(this.raycaster) !== null;
    if (!onCopy || !this.placer.grab(camera.position)) return false;
    // The page keeps its place under the finger as it moves.
    camera.updateMatrixWorld();
    this.projected.copy(this.hold.position).project(camera);
    this.grabOffset.set(this.projected.x - ndc.x, this.projected.y - ndc.y);
    this.finger = ndc;
    navigator.vibrate?.(12); // Android: a short buzz (iPhones have no vibration for web pages)
    this.emitPlace();
    return true;
  };

  private readonly handleHoldMove = (x: number, y: number): void => {
    if (this.carry?.active) this.carry.move(x, y);
    else if (this.finger) this.toNdc(x, y, this.finger);
  };

  /** The finger lifted: the copy stays where it is and turns to face the reader again. */
  private readonly handleDrop = (): void => {
    if (this.carry?.active) {
      this.carry.drop(this.map);
      return;
    }
    this.finger = null;
    // Closing the view while the copy is held drops it too (stop() disposes HoldDrag): tell the app nothing.
    if (this.stopped || this.placer.state !== 'drag') return;
    this.placer.drop();
    this.map?.reaim?.();
    this.emitPlace();
  };

  /** Client pixels to normalised device coordinates over the view. */
  private toNdc(x: number, y: number, out: THREE.Vector2): THREE.Vector2 {
    const rect = this.container.getBoundingClientRect();
    return out.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
  }
}
