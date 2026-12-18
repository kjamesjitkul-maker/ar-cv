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

import * as THREE from 'three';
import targetJson from '../assets/xr/cv.json';
import luminanceUrl from '../assets/xr/cv_luminance.png?url';
import { config, debug } from '../config';
import type { MapModule } from '../stage/map-contract';
import { DragTurn } from '../stage/drag';
import { PinchZoom } from '../stage/pinch';
import { addDebugHelpers, addLights, mapSpaceForAnchor } from '../stage/space';
import { TapDetector } from '../stage/tap';
import type { Xr8, Xr8CameraStatus, Xr8ImageDetail, Xr8Module, Xr8TrackingStatus } from '../types/xr8';
import { CameraSteady } from './camera-steady';
import { ArStartError, type ArEvents, type ArView } from './types';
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
}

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

  constructor(container: HTMLElement, events: ArEvents, options: XrOptions) {
    this.container = container;
    this.events = events;
    this.options = options;
    this.hold = new WorldHold(config.anchor, true);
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
    return this.seen;
  }

  get showing(): boolean {
    return this.shown;
  }

  get steadyState(): string {
    const room = this.world ? `room ${this.roomStatus || '?'}` : 'no room';
    return `${this.hold.state}, ${room}`;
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
    this.hold = new WorldHold(config.anchor, !this.world);
    xr.XrController.configure({
      imageTargetData: [imageTarget()],
      disableWorldTracking: !this.world,
      scale: 'responsive',
    });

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
    this.dragTurn = new DragTurn(this.container, this.handleDrag);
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
      listeners: [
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
    if (detail.status === 'NORMAL') {
      this.poorSince = -1;
      if (!this.shown && this.hold.ready && this.world) this.show();
    } else if (this.poorSince < 0) {
      this.poorSince = this.time;
    }
  }

  private show(): void {
    this.shown = true;
    this.display.visible = true;
    if (this.map) {
      this.map.show(!this.everShown);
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

  private readonly handleDrag = (dx: number, dy: number, done: boolean): void => {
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

    // With room tracking, the copy stays while the CV is out of view, unless the room itself has been
    // tracked poorly for a while (then the copy could drift, so it fades out until things recover).
    if (this.world && this.shown && !this.seen && this.poorSince >= 0 && this.time - this.poorSince > config.poorRoomMs / 1000) {
      this.hide();
    }

    if (this.debugGroup) this.debugGroup.visible = this.seen;
    if (this.sizedDebug) this.sizedDebug.visible = this.seen;
    this.updateZoom(dt);
    this.hold.step(dt);
    if (this.hold.ready) {
      this.display.position.copy(this.hold.position);
      this.display.quaternion.copy(this.hold.quaternion);
      this.display.scale.setScalar(this.hold.width);
    }
    this.steadyCamera(dt);
    this.map?.update({ dt, time: this.time, camera: this.camera, scale: this.zoomShown });
  }

  /**
   * With room tracking: draws from a smoothed camera (camera-steady.ts). The engine has just set the camera
   * from its own estimate for this frame (its three.js part runs before this one), and sets it again next
   * frame, so this changes only what is drawn and what a tap hits, never the tracking.
   */
  private steadyCamera(dt: number): void {
    if (!this.cameraSteady || !this.camera) return;
    if (!this.world || !this.hold.ready) {
      this.cameraSteady.reset(); // nothing shown yet, or the copy follows the CV: draw as the engine says
      return;
    }
    this.cameraSteady.update(this.camera.position, this.camera.quaternion, this.hold.width, dt);
    this.camera.position.copy(this.cameraSteady.position);
    this.camera.quaternion.copy(this.cameraSteady.quaternion);
    this.camera.updateMatrixWorld();
  }

  private updateZoom(dt: number): void {
    if (this.zoomShown === this.zoomTarget) return;
    const k = 1 - Math.exp(-config.zoom.followRate * dt);
    this.zoomShown += (this.zoomTarget - this.zoomShown) * k;
    if (Math.abs(this.zoomTarget - this.zoomShown) < this.zoomTarget * 1e-4) this.zoomShown = this.zoomTarget;
    this.sizer.scale.setScalar(this.zoomShown);
  }
}
