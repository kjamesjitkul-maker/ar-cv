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

  export class MindARThree {
    constructor(options: MindARThreeOptions);
    readonly renderer: WebGLRenderer;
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

  export class Compiler {
    compileImageTargets(
      images: ArrayLike<HTMLCanvasElement | HTMLImageElement>,
      onProgress: (percent: number) => void,
    ): Promise<unknown[]>;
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
