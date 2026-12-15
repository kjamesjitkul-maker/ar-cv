// mind-ar ships no TypeScript types. These cover only what this project uses,
// checked against the mind-ar 1.2.5 source.

declare module 'mind-ar/dist/mindar-image-three.prod.js' {
  import type { Group, PerspectiveCamera, Scene, WebGLRenderer } from 'three';

  export interface MindARThreeOptions {
    container: HTMLElement;
    /** URL of the compiled .mind target file. */
    imageTargetSrc: string;
    /** How many targets can be tracked at once. Default 1. */
    maxTrack?: number;
    /** "yes" (built-in overlay), "no", or a CSS selector of your own element. Default "yes". */
    uiLoading?: string;
    uiScanning?: string;
    uiError?: string;
    /** One-euro filter cutoff: lower cuts jitter. Default 0.001. */
    filterMinCF?: number | null;
    /** One-euro filter speed factor: higher cuts delay. Default 1000. */
    filterBeta?: number | null;
    /** Frames a target must be seen before it counts as found. Default 5. */
    warmupTolerance?: number | null;
    /** Frames a target must be missing before it counts as lost. Default 5. */
    missTolerance?: number | null;
    userDeviceId?: string | null;
    environmentDeviceId?: string | null;
  }

  export interface MindARThreeAnchor {
    group: Group;
    targetIndex: number;
    onTargetFound: (() => void) | null;
    onTargetLost: (() => void) | null;
    onTargetUpdate: (() => void) | null;
    visible: boolean;
  }

  /** The parts of MindAR's Controller this project touches when cleaning up. */
  export interface MindARController {
    readonly worker: Worker;
    stopProcessVideo(): void;
  }

  export class MindARThree {
    constructor(options: MindARThreeOptions);
    readonly renderer: WebGLRenderer;
    /** Created inside start(), once the camera is open. */
    readonly controller?: MindARController;
    /** A CSS3D renderer MindAR always creates. This project does not use it. */
    readonly cssRenderer: { domElement: HTMLElement };
    /** The camera's video element. Set once start() has opened the camera. */
    readonly video?: HTMLVideoElement;
    readonly scene: Scene;
    readonly cssScene: Scene;
    readonly camera: PerspectiveCamera;
    addAnchor(targetIndex: number): MindARThreeAnchor;
    start(): Promise<void>;
    /** Throws if called before start() has finished. */
    stop(): void;
    switchCamera(): void;
  }
}

declare module 'mind-ar/dist/mindar-image.prod.js' {
  type Input = HTMLCanvasElement | HTMLImageElement | HTMLVideoElement;

  /** 3 x 4 pose matrix in MindAR's own convention. */
  export type ModelViewTransform = number[][];

  export interface TrackedPoints {
    worldCoords: unknown[];
    screenCoords: unknown[];
  }

  /** What compileImageTargets resolves with, per target (only the parts this project reads). */
  export interface CompiledTarget {
    targetImage: { width: number; height: number };
    /** Detection data, one entry per scale of the image. */
    matchingData: { maximaPoints: unknown[]; minimaPoints: unknown[]; width: number; height: number }[];
    /** Tracking data: the 256 px and 128 px copies of the image and the points tracked on them. */
    trackingData: { points: unknown[]; width: number; height: number }[];
  }

  export class Compiler {
    compileImageTargets(
      images: ArrayLike<HTMLCanvasElement | HTMLImageElement>,
      onProgress: (percent: number) => void,
    ): Promise<CompiledTarget[]>;
    /** The compiled targets, in .mind format. */
    exportData(): Uint8Array;
  }

  export interface ControllerOptions {
    inputWidth: number;
    inputHeight: number;
    maxTrack?: number;
    warmupTolerance?: number | null;
    missTolerance?: number | null;
    filterMinCF?: number | null;
    filterBeta?: number | null;
  }

  export class Controller {
    constructor(options: ControllerOptions);
    readonly worker: Worker;
    /** Camera intrinsics MindAR assumes: [[f, 0, cx], [0, f, cy], [0, 0, 1]], with a 45 degree vertical field of view. */
    readonly projectionTransform: number[][];
    addImageTargetsFromBuffer(buffer: ArrayBuffer | Uint8Array): { dimensions: [number, number][] };
    /** Compiles and runs every GPU kernel once, as MindARThree.start() does before opening the camera. */
    dummyRun(input: Input): void;
    detect(input: Input): Promise<{ featurePoints: unknown[] }>;
    match(
      featurePoints: unknown[],
      targetIndex: number,
    ): Promise<{ modelViewTransform: ModelViewTransform | null | undefined }>;
    track(input: Input, modelViewTransform: ModelViewTransform, targetIndex: number): Promise<TrackedPoints>;
    trackUpdate(modelViewTransform: ModelViewTransform, points: TrackedPoints): Promise<ModelViewTransform | null>;
    /** Stops processing and asks the worker to clean up. It does not terminate the worker. */
    dispose(): void;
  }
}
