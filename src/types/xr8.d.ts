// The 8th Wall engine (@8thwall/engine-binary 1.0.0) ships no TypeScript types. These cover only what this
// project uses, from the engine's docs (https://8thwall.org/docs) and checked against its xr.js.

import type { PerspectiveCamera, Scene, WebGLRenderer } from 'three';

export interface Xr8Vector {
  x: number;
  y: number;
  z: number;
}

export interface Xr8Quaternion {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** reality.imagefound / imageupdated / imagelost. */
export interface Xr8ImageDetail {
  name: string;
  type: string;
  /** The image's centre, in the scene's world space. */
  position: Xr8Vector;
  /** The image's turn: its picture lies in its local x-y plane, facing +z. */
  rotation: Xr8Quaternion;
  /** Multiply objects attached to the image by this... */
  scale: number;
  /** ...and the image is this wide and tall (flat images). */
  scaledWidth?: number;
  scaledHeight?: number;
}

/** reality.trackingstatus: how well the room is tracked. */
export interface Xr8TrackingStatus {
  status: string; // 'NORMAL' or 'LIMITED'
  reason?: string; // e.g. 'INITIALIZING', 'TOO_MUCH_MOTION', 'NOT_ENOUGH_TEXTURE'
}

export interface Xr8CameraStatus {
  status: 'requesting' | 'hasStream' | 'hasVideo' | 'failed' | string;
  /** With 'failed': 'DENY_CAMERA', 'NO_CAMERA' or 'UNSPECIFIED'. */
  reason?: string;
  stream?: MediaStream;
}

/** XrController.hitTest: a tracked point (or surface) under a point on the screen, in the scene's space. */
export interface Xr8HitResult {
  type: 'FEATURE_POINT' | 'ESTIMATED_SURFACE' | 'DETECTED_SURFACE' | 'UNSPECIFIED';
  position: Xr8Vector;
  rotation: Xr8Quaternion;
  distance: number;
}

export interface Xr8Listener {
  event: string;
  process(event: { name: string; detail: unknown }): void;
}

export interface Xr8Module {
  name: string;
  onStart?(args: unknown): void;
  onUpdate?(args: unknown): void;
  onCameraStatusChange?(status: Xr8CameraStatus): void;
  onException?(error: unknown): void;
  listeners?: Xr8Listener[];
}

export interface Xr8ImageTarget {
  imagePath: string;
  name: string;
  type: string;
  properties: Record<string, unknown>;
  metadata?: unknown;
}

export interface Xr8 {
  loadChunk(chunk: 'slam' | 'face'): Promise<void>;
  addCameraPipelineModule(module: Xr8Module): void;
  addCameraPipelineModules(modules: Xr8Module[]): void;
  clearCameraPipelineModules(): void;
  run(options: {
    canvas: HTMLCanvasElement;
    allowedDevices?: string;
    cameraConfig?: { direction: string };
    verbose?: boolean;
  }): void;
  stop(): void;
  XrController: {
    pipelineModule(): Xr8Module;
    configure(options: {
      imageTargetData?: Xr8ImageTarget[];
      disableWorldTracking?: boolean;
      scale?: 'responsive' | 'absolute';
      /** Keep the tracked points, so hitTest can find FEATURE_POINT hits (reset when the engine stops). */
      enableWorldPoints?: boolean;
    }): void;
    /**
     * What lies under (x, y), each 0 to 1 from the top left of the camera view. Synchronous; [] before the
     * engine is ready. This build never detects planes, so only FEATURE_POINT hits are useful.
     */
    hitTest(x: number, y: number, includedTypes?: string[]): Xr8HitResult[];
    /** Where the camera starts: with scale 'responsive', origin.y becomes the scene's unit of height. */
    updateCameraProjectionMatrix(options: { origin?: Xr8Vector; facing?: Xr8Quaternion; updateRecenterPoint?: boolean }): void;
  };
  GlTextureRenderer: { pipelineModule(): Xr8Module };
  Threejs: {
    pipelineModule(): Xr8Module;
    xrScene(): { scene: Scene; camera: PerspectiveCamera; renderer: WebGLRenderer };
  };
  XrConfig: {
    device(): { MOBILE: string; MOBILE_AND_HEADSETS: string; ANY: string };
    camera(): { FRONT: string; BACK: string; ANY: string };
  };
  XrDevice: {
    isDeviceBrowserCompatible(options?: { allowedDevices?: string }): boolean;
  };
}

declare global {
  interface Window {
    XR8?: Xr8;
    /** The engine's three.js module looks for three.js here. */
    THREE?: unknown;
  }
}
