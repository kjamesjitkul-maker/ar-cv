// The AR view. MindAR opens the rear camera and tracks the printed sheet; this
// class pins the map to the sheet, holds it still through a trembling hand on top
// of MindAR's own filter (steady.ts), holds the map still for a moment when the
// sheet is lost, turns taps into map picks, resizes the map when the reader
// pinches and passes one-finger drags on to the map.

import * as THREE from 'three';
import { MindARThree, type MindARThreeAnchor } from 'mind-ar/dist/mindar-image-three.prod.js';
import targetUrl from '../assets/sheet/sheet.mind?url';
import { config, debug } from '../config';
import type { MapModule } from '../stage/map-contract';
import { DragTurn } from '../stage/drag';
import { HoldDrag } from '../stage/hold-drag';
import { MapCarry } from '../stage/carry';
import { PinchZoom } from '../stage/pinch';
import { addDebugHelpers, addLights, mapSpaceForAnchor } from '../stage/space';
import { TapDetector } from '../stage/tap';
import { SteadyPose } from './steady';
import { ArStartError, type ArEvents, type ArView } from './types';

export { ArStartError, type ArEvents, type ArProblem } from './types';

let targetRequest: Promise<string> | null = null;

/**
 * Downloads the compiled target once and keeps it as an object URL. MindAR's start()
 * hangs for ever if the target fails to load, so it only ever gets a file that is
 * already here and has been checked.
 */
export function loadTarget(): Promise<string> {
  if (!targetRequest) {
    const request = fetchTarget();
    request.catch(() => {
      if (targetRequest === request) targetRequest = null; // let a later attempt retry
    });
    targetRequest = request;
  }
  return targetRequest;
}

async function fetchTarget(): Promise<string> {
  const response = await fetch(targetUrl);
  if (!response.ok) throw new Error(`The tracking file did not load (HTTP ${response.status}).`);
  // A wrong path is answered with the web page itself and status 200 by Vite, so check what came back.
  if ((response.headers.get('content-type') ?? '').includes('text/html')) {
    throw new Error('The tracking file address returned a web page.');
  }
  const blob = await response.blob();
  const first = new Uint8Array(await blob.slice(0, 1).arrayBuffer())[0];
  const looksCompiled = first !== undefined && ((first >= 0x80 && first <= 0x8f) || first === 0xde || first === 0xdf);
  if (!looksCompiled) throw new Error('The tracking file is not a compiled .mind file.');
  return URL.createObjectURL(blob);
}

/** Adds config.camera's size to MindAR's camera request, which asks for none (so phones give 640 x 480). */
function withCameraSize(constraints?: MediaStreamConstraints): MediaStreamConstraints | undefined {
  const size = config.camera;
  if (!size || !constraints || typeof constraints.video !== 'object') return constraints;
  return { ...constraints, video: { ...constraints.video, width: { ideal: size.width }, height: { ideal: size.height } } };
}

function cameraErrorName(error: unknown): string {
  return error instanceof Error || error instanceof DOMException ? error.name : '';
}

function toStartError(error: unknown, cameraError: unknown): ArStartError {
  if (error instanceof ArStartError) return error;
  if (cameraError !== null) {
    const name = cameraErrorName(cameraError);
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      return new ArStartError('denied', 'Camera access was not allowed.');
    }
    return new ArStartError('no-camera', `The camera could not be opened (${name || 'unknown error'}).`);
  }
  const message = error instanceof Error ? error.message : String(error);
  return new ArStartError('engine', `The tracking engine did not start: ${message}`);
}

export class ArSession implements ArView {
  private readonly container: HTMLElement;
  private readonly events: ArEvents;
  private readonly mindar: MindARThree;
  private readonly anchor: MindARThreeAnchor;
  /** Follows the tracked sheet, smoothed. */
  private readonly display = new THREE.Group();
  /** Map space: origin at the sheet's centre, +Y up out of the paper. */
  private readonly space = mapSpaceForAnchor();
  /** Turns the map towards the phone when config.followStrength > 0. */
  private readonly facing = new THREE.Group();
  /** Sizes the map about the sheet's centre: config.mapScale, then the reader's pinch. */
  private readonly sizer = new THREE.Group();
  /** ?debug helpers, shown only while MindAR reports the sheet as tracked; the allowed space is sized with the map. */
  private readonly debugGroup: THREE.Group | null = null;
  private readonly sizedDebug: THREE.Group | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private tap: TapDetector | null = null;
  private pinch: PinchZoom | null = null;
  private dragTurn: DragTurn | null = null;
  /** A long press on a part of the map that the map moves itself (a website window). */
  private holdDrag: HoldDrag | null = null;
  private carry: MapCarry | null = null;
  private map: MapModule | null = null;
  private stream: MediaStream | null = null;

  private started = false;
  private stopped = false;
  private shown = false;
  private everShown = false;
  private lostTimer = 0;
  private snapNext = true;
  private lastFrame: number | null = null;
  private time = 0;
  private facingAngle = 0;
  /** The map scale the reader asked for, and the one shown this frame (it eases towards the first). */
  private zoomTarget = config.mapScale;
  private zoomShown = config.mapScale;

  // Scratch objects, so a frame allocates nothing
  private readonly targetPosition = new THREE.Vector3();
  private readonly targetQuaternion = new THREE.Quaternion();
  private readonly targetScale = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly cameraInMap = new THREE.Vector3();
  /** Holds the shown pose still through a trembling hand (config.steady), or null for plain smoothing. */
  private readonly steady = config.steady ? new SteadyPose(config.steady) : null;

  /** targetSrc: the object URL from loadTarget(). */
  constructor(container: HTMLElement, targetSrc: string, events: ArEvents) {
    this.container = container;
    this.events = events;
    this.mindar = new MindARThree({
      container,
      imageTargetSrc: targetSrc,
      maxTrack: 1,
      uiLoading: 'no',
      uiScanning: 'no',
      uiError: 'no',
      filterMinCF: config.tracking.filterMinCF,
      filterBeta: config.tracking.filterBeta,
      warmupTolerance: config.tracking.warmupTolerance,
      missTolerance: config.tracking.missTolerance,
    });
    // MindAR renders at the full device pixel ratio (3 on recent iPhones); 2 looks the same and costs far less.
    this.mindar.renderer.setPixelRatio(Math.min(window.devicePixelRatio, config.maxPixelRatio));
    // MindAR always adds a CSS3D layer on top of the canvas. It is unused, and would catch taps.
    this.mindar.cssRenderer.domElement.style.display = 'none';

    this.anchor = this.mindar.addAnchor(0);
    this.anchor.onTargetFound = () => this.found();
    this.anchor.onTargetLost = () => this.lost();

    this.display.matrixAutoUpdate = false;
    this.display.visible = false; // until the sheet is first found
    this.sizer.scale.setScalar(this.zoomShown);
    this.facing.add(this.sizer);
    this.space.add(this.facing);
    addLights(this.space);
    if (debug) {
      this.debugGroup = new THREE.Group();
      this.sizedDebug = new THREE.Group();
      addDebugHelpers(this.debugGroup, this.sizedDebug);
      this.space.add(this.debugGroup);
      this.sizer.add(this.sizedDebug);
    }
    this.display.add(this.space);
    this.mindar.scene.add(this.display);
  }

  /** The renderer the map is drawn with. */
  get renderer(): THREE.WebGLRenderer {
    return this.mindar.renderer;
  }

  /** Is the sheet tracked right now (MindAR's raw state, without the hold)? */
  get tracking(): boolean {
    return this.anchor.visible;
  }

  /** Is the copy showing? */
  get showing(): boolean {
    return this.shown;
  }

  /** For ?debug: is the shown map still for good, holding still, gliding after the sheet, or is the hold off? */
  get steadyState(): 'still' | 'hold' | 'glide' | 'off' {
    if (!this.steady) return 'off';
    if (this.steady.still) return 'still';
    return this.steady.moving ? 'glide' : 'hold';
  }

  /** The map's scale this frame: map units per sheet width (config.mapScale, then the reader's pinch). */
  get mapScale(): number {
    return this.zoomShown;
  }

  /** The camera picture's size, as the camera reports it (for ?debug), or '' before it opens. */
  get cameraSize(): string {
    const settings = this.stream?.getVideoTracks()[0]?.getSettings();
    return settings?.width && settings.height ? `${settings.width}x${settings.height}` : '';
  }

  /** Hands the map to the session, which places it on the sheet and disposes of it in stop(). */
  attach(map: MapModule): void {
    this.map = map;
    this.sizer.add(map.root);
    if (this.shown) {
      // The sheet was found before the map was ready.
      map.show(true);
      this.everShown = true;
    }
  }

  /**
   * Opens the camera (the browser asks for permission here) and starts tracking.
   * Rejects with an ArStartError. Must be called from a tap, so iOS allows the camera.
   */
  async start(): Promise<void> {
    const media = navigator.mediaDevices as MediaDevices | undefined;
    if (!window.isSecureContext || !media || typeof media.getUserMedia !== 'function') {
      throw new ArStartError('unsupported', 'This browser cannot open the camera on this page.');
    }

    // MindAR swallows the reason the camera failed to open, so listen in on getUserMedia.
    // The 30 s watchdog starts once the camera is open, so a slow answer to the permission prompt is fine.
    const hadOwn = Object.hasOwn(media, 'getUserMedia');
    const previous = media.getUserMedia;
    let cameraError: unknown = null;
    let watchdog = 0;
    let failStart: (reason: Error) => void = () => {};
    const startFailed = new Promise<never>((_, reject) => {
      failStart = reject;
    });
    startFailed.catch(() => {}); // a late failure after start() settled must not be reported as unhandled

    media.getUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
      try {
        const stream = await previous.call(media, withCameraSize(constraints));
        if (this.stopped) {
          // Closed while the permission prompt was up: hand the camera straight back.
          stream.getTracks().forEach((track) => track.stop());
          throw new DOMException('The AR view was closed.', 'AbortError');
        }
        this.stream = stream;
        for (const track of stream.getVideoTracks()) {
          // 'ended' fires only when the system ends the track, not when stop() is called.
          track.addEventListener('ended', () => {
            if (!this.stopped) this.events.onCameraEnded();
          });
        }
        this.events.onCameraOpen();
        watchdog = window.setTimeout(
          () => failStart(new Error(`tracking had not started after ${config.startTimeoutMs / 1000} s`)),
          config.startTimeoutMs,
        );
        return stream;
      } catch (error) {
        cameraError = error;
        throw error;
      }
    };
    // MindAR runs part of its start-up in a promise nobody waits on, so a GPU error there
    // (MindAR issue #581) only shows up as an unhandled rejection.
    const onUnhandled = (event: PromiseRejectionEvent): void => {
      failStart(event.reason instanceof Error ? event.reason : new Error(String(event.reason)));
    };
    window.addEventListener('unhandledrejection', onUnhandled);

    try {
      await Promise.race([this.mindar.start(), startFailed]);
    } catch (error) {
      this.releaseCamera();
      this.stopController();
      throw toStartError(error, cameraError);
    } finally {
      window.clearTimeout(watchdog);
      window.removeEventListener('unhandledrejection', onUnhandled);
      if (hadOwn) media.getUserMedia = previous;
      else Reflect.deleteProperty(media, 'getUserMedia');
    }

    this.started = true;
    if (this.stopped) {
      this.stopEngine(); // closed while starting: stop() left this part to now
      return;
    }
    this.tap = new TapDetector(this.container, this.handleTap);
    this.pinch = new PinchZoom(this.container, this.handleZoom);
    this.dragTurn = new DragTurn(this.container, this.handleDrag, this.handleDragStart);
    const carry = new MapCarry(this.container);
    this.carry = carry;
    this.holdDrag = new HoldDrag(
      this.container,
      {
        onHold: (x, y) => this.shown && carry.hold(this.map, this.mindar.camera, x, y),
        onMove: (x, y) => carry.move(x, y),
        onDrop: () => carry.drop(this.map),
      },
      config.tap,
    );
    this.mindar.renderer.setAnimationLoop(this.frame);
  }

  /** Stops the camera and tracking and frees everything, the map included. Safe to call at any time. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    window.clearTimeout(this.lostTimer);
    this.tap?.dispose();
    this.tap = null;
    this.pinch?.dispose();
    this.pinch = null;
    this.dragTurn?.dispose();
    this.dragTurn = null;
    this.holdDrag?.dispose();
    this.holdDrag = null;
    this.carry = null;
    const renderer = this.mindar.renderer;
    renderer.setAnimationLoop(null);
    // MindAR's stop() throws until its start() has finished; if it is still starting, start() calls this when it returns.
    if (this.started) this.stopEngine();
    this.releaseCamera();
    this.map?.dispose();
    this.map = null;
    renderer.dispose();
    renderer.forceContextLoss(); // iOS allows only a few WebGL contexts per page
    this.container.replaceChildren();
  }

  // --- internals ---

  private stopEngine(): void {
    try {
      this.mindar.stop();
    } catch (error) {
      console.warn('[AR] stop', error);
    }
    this.stopController();
  }

  /** MindAR's own clean-up leaves its worker running. */
  private stopController(): void {
    const controller = this.mindar.controller;
    if (!controller) return;
    controller.stopProcessVideo();
    controller.worker.terminate();
  }

  private releaseCamera(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  private found(): void {
    window.clearTimeout(this.lostTimer);
    this.lostTimer = 0;
    if (!this.shown) {
      this.shown = true;
      this.snapNext = true; // jump straight to the sheet instead of gliding in from where it was lost
      this.display.visible = true;
      if (this.map) {
        this.map.show(!this.everShown);
        this.everShown = true;
      }
    }
    this.events.onFound();
  }

  private lost(): void {
    window.clearTimeout(this.lostTimer);
    this.lostTimer = window.setTimeout(() => {
      this.lostTimer = 0;
      this.shown = false;
      this.map?.hide();
      this.events.onLost();
    }, config.lostHoldMs);
  }

  private readonly handleTap = (ndc: THREE.Vector2): void => {
    if (!this.map || (!this.shown && !this.map.holding)) {
      this.events.onTap(null);
      return;
    }
    this.raycaster.setFromCamera(ndc, this.mindar.camera);
    this.events.onTap(this.map.pick(this.raycaster));
  };

  /** Pinch: the map grows or shrinks about the sheet's centre, so it always stands on the paper. */
  private readonly handleZoom = (factor: number): void => {
    if (!this.shown) return; // nothing on screen to resize
    this.zoomTarget = THREE.MathUtils.clamp(this.zoomTarget * factor, config.zoom.min, config.zoom.max);
    this.events.onZoom();
  };

  /** A drag starts: tell the map where, so it can scroll the page under the finger. */
  private readonly handleDragStart = (ndc: THREE.Vector2): void => {
    if (!this.map?.press || !this.shown || this.carry?.active) return;
    this.raycaster.setFromCamera(ndc, this.mindar.camera);
    this.map.press(this.raycaster);
  };

  /** One finger: the map turns itself (if it can), and eases back when the finger lifts. */
  private readonly handleDrag = (dx: number, dy: number, done: boolean): void => {
    if (!this.map?.drag || this.carry?.active) return;
    if (!this.shown && !done) return; // nothing on screen to turn
    this.map.drag(dx, dy, done);
    if (!done) this.events.onDrag();
  };

  private readonly frame = (now: number): void => {
    const seconds = now / 1000;
    const dt = this.lastFrame === null ? 0 : Math.min(0.1, Math.max(0, seconds - this.lastFrame));
    this.lastFrame = seconds;
    this.time += dt;

    const tracking = this.anchor.visible;
    if (this.debugGroup) this.debugGroup.visible = tracking;
    if (this.sizedDebug) this.sizedDebug.visible = tracking;
    this.updateZoom(dt);
    if (tracking) {
      // The shown pose holds still through a trembling hand and glides when the phone really moves
      // (config.steady); with the hold off, it eases towards the tracked pose a little every frame.
      this.anchor.group.matrix.decompose(this.targetPosition, this.targetQuaternion, this.targetScale);
      if (this.snapNext) {
        this.position.copy(this.targetPosition);
        this.quaternion.copy(this.targetQuaternion);
        this.scale.copy(this.targetScale);
        this.steady?.snap(this.targetPosition, this.targetQuaternion, this.targetScale);
        this.snapNext = false;
      } else if (this.steady) {
        this.steady.update(this.targetPosition, this.targetQuaternion, this.targetScale, dt);
        this.position.copy(this.steady.position);
        this.quaternion.copy(this.steady.quaternion);
        this.scale.copy(this.steady.scale);
      } else {
        const k = 1 - Math.exp(-config.followRate * dt);
        this.position.lerp(this.targetPosition, k);
        this.quaternion.slerp(this.targetQuaternion, k);
        this.scale.lerp(this.targetScale, k);
      }
      this.display.matrix.compose(this.position, this.quaternion, this.scale);
      this.display.matrixWorldNeedsUpdate = true;
    }
    this.updateFacing(dt);

    this.carry?.step(this.map, this.mindar.camera);
    this.map?.update({ dt, time: this.time, camera: this.mindar.camera, scale: this.zoomShown });
    this.mindar.renderer.render(this.mindar.scene, this.mindar.camera);
  };

  /** Eases the shown map scale towards the one the reader pinched to. */
  private updateZoom(dt: number): void {
    if (this.zoomShown === this.zoomTarget) return;
    const k = 1 - Math.exp(-config.zoom.followRate * dt);
    this.zoomShown += (this.zoomTarget - this.zoomShown) * k;
    if (Math.abs(this.zoomTarget - this.zoomShown) < this.zoomTarget * 1e-4) this.zoomShown = this.zoomTarget;
    this.sizer.scale.setScalar(this.zoomShown);
  }

  /** config.followStrength: 0 keeps the map fixed on the paper, 1 turns it to face the phone. */
  private updateFacing(dt: number): void {
    const strength = config.followStrength;
    if (strength <= 0) return;
    this.space.updateWorldMatrix(true, false);
    this.cameraInMap.setFromMatrixPosition(this.mindar.camera.matrixWorld);
    this.space.worldToLocal(this.cameraInMap);
    const target = Math.atan2(this.cameraInMap.x, this.cameraInMap.z) * strength;
    const delta = Math.atan2(Math.sin(target - this.facingAngle), Math.cos(target - this.facingAngle));
    this.facingAngle += delta * (1 - Math.exp(-config.followRate * dt));
    this.facing.rotation.y = this.facingAngle;
  }
}
