// Runs MindAR's image-tracking engine once on a generated test image, without
// the camera. It compiles a small target, warms up the GPU kernels the way
// MindARThree.start() does, then detects, matches and tracks the target in a
// fake camera frame.
//
// Why: MindAR issue #581 (https://github.com/hiukim/mind-ar-js/issues/581)
// reports its GPU kernels failing on iOS 27 with "Failed to link vertex and
// fragment shaders". This shows whether a device can run the tracker at all,
// before anyone points a camera at paper.

import type { Controller as MindARController } from 'mind-ar/dist/mindar-image.prod.js';

export interface EngineCheckResult {
  state: 'ok' | 'warn' | 'fail';
  detail: string;
}

const FRAME_WIDTH = 640;
const FRAME_HEIGHT = 480;
const TARGET_SIZE = 320;
const TARGET_SIZE_IN_FRAME = 400;
const STEP_TIMEOUT_MS = 30_000;

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is not available');
  return context;
}

/** Small seeded random generator (mulberry32), so every device gets the same test image. */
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

/** A non-repeating pattern of grey shapes, which gives the detector plenty of corners and blobs. */
function drawTarget(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TARGET_SIZE;
  canvas.height = TARGET_SIZE;
  const context = context2d(canvas);
  const random = seededRandom(20261214);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, TARGET_SIZE, TARGET_SIZE);
  for (let i = 0; i < 140; i += 1) {
    const grey = Math.floor(random() * 256);
    context.fillStyle = `rgb(${grey}, ${grey}, ${grey})`;
    const x = random() * TARGET_SIZE;
    const y = random() * TARGET_SIZE;
    const width = 6 + random() * TARGET_SIZE * 0.18;
    const height = 6 + random() * TARGET_SIZE * 0.18;
    if (random() < 0.5) {
      context.fillRect(x - width / 2, y - height / 2, width, height);
    } else {
      context.beginPath();
      context.ellipse(x, y, width / 2, height / 2, random() * Math.PI, 0, Math.PI * 2);
      context.fill();
    }
  }
  return canvas;
}

/** A fake camera frame that shows the target straight on. */
function drawFrame(target: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = FRAME_WIDTH;
  canvas.height = FRAME_HEIGHT;
  const context = context2d(canvas);
  context.fillStyle = '#808080';
  context.fillRect(0, 0, FRAME_WIDTH, FRAME_HEIGHT);
  const x = (FRAME_WIDTH - TARGET_SIZE_IN_FRAME) / 2;
  const y = (FRAME_HEIGHT - TARGET_SIZE_IN_FRAME) / 2;
  context.drawImage(target, x, y, TARGET_SIZE_IN_FRAME, TARGET_SIZE_IN_FRAME);
  return canvas;
}

/** MindAR's worker steps never settle if the worker fails, so give each step a deadline. */
function withTimeout<T>(step: string, promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error(`${step} timed out after ${STEP_TIMEOUT_MS / 1000} s`)),
      STEP_TIMEOUT_MS,
    );
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

export async function runEngineCheck(): Promise<EngineCheckResult> {
  let controller: MindARController | undefined;
  try {
    const { Compiler, Controller } = await import('mind-ar/dist/mindar-image.prod.js');
    const target = drawTarget();
    const frame = drawFrame(target);

    const compiler = new Compiler();
    await withTimeout('Compiling the test image', compiler.compileImageTargets([target], () => {}));

    controller = new Controller({ inputWidth: FRAME_WIDTH, inputHeight: FRAME_HEIGHT });
    controller.addImageTargetsFromBuffer(compiler.exportData());

    // The same GPU warm-up that MindARThree.start() runs before the camera opens.
    const warmupStart = performance.now();
    controller.dummyRun(frame);
    const warmup = formatMs(performance.now() - warmupStart);

    const { featurePoints } = await withTimeout('Detection', controller.detect(frame));
    const { modelViewTransform } = await withTimeout('Matching', controller.match(featurePoints, 0));
    if (!modelViewTransform) {
      return { state: 'warn', detail: `runs, but missed the test image (${featurePoints.length} points)` };
    }
    const tracked = await withTimeout('Tracking', controller.track(frame, modelViewTransform, 0));
    const pose = await withTimeout('Pose update', controller.trackUpdate(modelViewTransform, tracked));
    if (!pose) {
      return { state: 'warn', detail: `found the test image, then lost it (${tracked.worldCoords.length} points)` };
    }
    return { state: 'ok', detail: `tracks a test image · warm-up ${warmup}` };
  } catch (error) {
    console.error('[tracking engine]', error);
    return { state: 'fail', detail: error instanceof Error ? error.message : String(error) };
  } finally {
    if (controller) {
      controller.dispose();
      // dispose() only messages the worker; it never stops it.
      controller.worker.terminate();
    }
  }
}
