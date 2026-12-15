// ?check: the Phase 0 diagnostics page. It confirms the site deploys, and that
// the phone's browser can run the parts the AR experience needs. The camera is not used.

import { runEngineCheck } from '../ar/engine-check';
import './check.css';

type State = 'ok' | 'warn' | 'fail';
type Report = (state: State, detail: string) => void;

const page = document.createElement('main');
page.className = 'check-page';
page.innerHTML = `
  <p class="eyebrow">AR CV · Diagnostics</p>
  <h1>Can this browser run the AR CV?</h1>
  <p class="lede">These checks confirm the browser can run the AR parts. The camera is not used here.
    <a href="./">Back to the AR CV</a></p>
  <canvas id="cube" aria-label="Spinning cube drawn with three.js"></canvas>
  <ul id="checks" class="checks" aria-live="polite"></ul>
  <p id="build" class="build"></p>
  <p id="agent" class="build"></p>`;
document.body.append(page);
document.title = 'AR CV · Diagnostics';

const checkList = page.querySelector<HTMLUListElement>('#checks');
const cubeCanvas = page.querySelector<HTMLCanvasElement>('#cube');
const buildLine = page.querySelector<HTMLParagraphElement>('#build');
const agentLine = page.querySelector<HTMLParagraphElement>('#agent');

function addCheck(label: string): Report {
  const item = document.createElement('li');
  item.className = 'check';
  const mark = document.createElement('span');
  mark.className = 'mark';
  mark.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.textContent = label;
  const detail = document.createElement('span');
  detail.className = 'detail';
  detail.textContent = 'waiting…';
  item.append(mark, name, detail);
  checkList?.append(item);
  return (state, text) => {
    item.className = `check ${state}`;
    detail.textContent = text;
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function elapsed(since: number): string {
  const ms = performance.now() - since;
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function detectWebGL(): string | null {
  const probe = document.createElement('canvas');
  const gl2 = probe.getContext('webgl2');
  const gl = gl2 ?? probe.getContext('webgl');
  if (!gl) return null;
  // Free the probe context straight away; iOS limits how many can be open.
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return gl2 ? 'WebGL 2' : 'WebGL 1';
}

/** Spins a cube and resolves with the frame rate over the first two visible seconds. */
function startCube(THREE: typeof import('three'), canvas: HTMLCanvasElement): Promise<number | null> {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
  camera.position.set(0, 0, 4);
  const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshNormalMaterial());
  scene.add(cube);

  const fit = (): void => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  fit();
  new ResizeObserver(fit).observe(canvas);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  return new Promise((resolve) => {
    let measured = false;
    let frames = 0;
    let measureStart = 0;
    const finish = (fps: number | null): void => {
      if (measured) return;
      measured = true;
      resolve(fps);
    };
    // Give up on the measurement if the page stays hidden.
    window.setTimeout(() => finish(null), 5000);

    const loop = (time: number): void => {
      if (!reduceMotion.matches) {
        cube.rotation.x = time * 0.0004;
        cube.rotation.y = time * 0.0007;
      }
      renderer.render(scene, camera);
      if (measured) return;
      if (frames === 0) measureStart = time;
      frames += 1;
      if (time - measureStart >= 2000) {
        finish(Math.round(((frames - 1) * 1000) / (time - measureStart)));
      }
    };

    renderer.setAnimationLoop(loop);
    document.addEventListener('visibilitychange', () => {
      frames = 0;
      renderer.setAnimationLoop(document.hidden ? null : loop);
    });
  });
}

const reportSecure = addCheck('Secure connection');
const reportCamera = addCheck('Camera API');
const reportWebGL = addCheck('WebGL');
const reportThree = addCheck('three.js');
const reportRendering = addCheck('Rendering');
const reportMindAR = addCheck('MindAR');
const reportEngine = addCheck('Tracking engine');

if (window.isSecureContext) {
  reportSecure('ok', location.protocol === 'https:' ? 'HTTPS' : 'localhost');
} else {
  reportSecure('fail', 'not secure, so the camera will be blocked');
}

if (typeof navigator.mediaDevices?.getUserMedia === 'function') {
  reportCamera('ok', 'available, not used yet');
} else {
  reportCamera('fail', 'not available');
}

const webGL = detectWebGL();
reportWebGL(webGL ? 'ok' : 'fail', webGL ?? 'not available');

async function checkThree(): Promise<void> {
  const started = performance.now();
  let THREE: typeof import('three');
  try {
    THREE = await import('three');
  } catch (error) {
    console.error('[three.js]', error);
    reportThree('fail', errorText(error));
    reportRendering('fail', 'three.js did not load');
    return;
  }
  reportThree('ok', `r${THREE.REVISION} · ${elapsed(started)}`);

  if (!webGL || !cubeCanvas) {
    reportRendering('fail', 'needs WebGL');
    return;
  }
  try {
    const fps = await startCube(THREE, cubeCanvas);
    if (fps === null) {
      reportRendering('warn', 'not measured, page was hidden');
    } else {
      reportRendering(fps >= 50 ? 'ok' : 'warn', `${fps} fps`);
    }
  } catch (error) {
    console.error('[rendering]', error);
    reportRendering('fail', errorText(error));
  }
}

async function checkMindAR(): Promise<boolean> {
  const started = performance.now();
  try {
    const { MindARThree } = await import('mind-ar/dist/mindar-image-three.prod.js');
    if (typeof MindARThree !== 'function') {
      reportMindAR('fail', 'loaded, but MindARThree is missing');
      return false;
    }
    reportMindAR('ok', `loaded · ${elapsed(started)}`);
    return true;
  } catch (error) {
    console.error('[MindAR]', error);
    reportMindAR('fail', errorText(error));
    return false;
  }
}

async function checkEngine(): Promise<void> {
  if (!webGL) {
    reportEngine('fail', 'needs WebGL');
    return;
  }
  reportEngine('warn', 'running…');
  const result = await runEngineCheck();
  reportEngine(result.state, result.detail);
}

// One after another, so the frame-rate reading is not disturbed by MindAR
// loading and compiling its GPU kernels at the same time.
async function runChecks(): Promise<void> {
  await checkThree();
  if (await checkMindAR()) {
    await checkEngine();
  } else {
    reportEngine('fail', 'MindAR did not load');
  }
}

void runChecks();

const buildSha = import.meta.env.VITE_BUILD_SHA;
if (buildLine) {
  buildLine.textContent = buildSha ? `Build ${buildSha.slice(0, 7)}` : `Local ${import.meta.env.MODE} build`;
}
if (agentLine) {
  agentLine.textContent = navigator.userAgent;
}
