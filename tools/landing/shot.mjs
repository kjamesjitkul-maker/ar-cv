// npm run landing [-- <the app's address, default http://127.0.0.1:5181/>]
//
// Makes the start screen's picture (src/assets/landing/website-from-cv.webp; James, 21 Dec 2026: "adjust
// the screen so it would somewhat show what they're gonna see"): the website view as the no-camera view
// draws it, the website floating above the glowing CV, seen a little from the side and below. It needs
// `npm run dev` running (the view's test hook, window.__preview, exists only there) and Google Chrome
// (CHROME=<path> to use another). Run it again after `npm run site` changes the website's pictures.
//
// The view is drawn twice, once on black and once on white, and the two give each pixel's colour and how
// see-through it is, so the picture has no background of its own: the start screen's desk shows round it,
// and the light from the CV stays soft. Cropped to what is drawn, with a margin.

import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = new URL('?preview', process.argv[2] ?? 'http://127.0.0.1:5181/').href;
const OUT = fileURLToPath(new URL('../../src/assets/landing/website-from-cv.webp', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** The window drawn (CSS px, twice as many pixels), upright so the website has its tall shape, as on a phone. */
const SCREEN = { width: 520, height: 640, scale: 2 };
/**
 * The viewpoint, from the view's own: this many times as far, turned this far round to the reader's left
 * and lowered this far (degrees), and aimed this share of the distance lower, so the CV fits underneath.
 */
const VIEW = { farther: 1.18, turn: -12, lower: -12, down: 0.04 };
/** The picture's margin round what is drawn (px) and its WebP quality. */
const PICTURE = { margin: 24, quality: 0.82 };

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const profile = await mkdtemp(join(tmpdir(), 'landing-shot-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'],
});
const wsUrl = await new Promise((done, fail) => {
  let text = '';
  chrome.stderr.on('data', (chunk) => {
    text += chunk;
    const match = text.match(/DevTools listening on (ws:\/\/\S+)/);
    if (match) done(match[1]);
  });
  chrome.on('exit', () => fail(new Error('Chrome did not start')));
});

const socket = new WebSocket(wsUrl);
await new Promise((done) => (socket.onopen = done));
let nextId = 1;
const waiting = new Map();
socket.onmessage = (event) => {
  const message = JSON.parse(event.data);
  const call = waiting.get(message.id);
  if (!call) return;
  waiting.delete(message.id);
  if (message.error) call.fail(new Error(message.error.message));
  else call.done(message.result);
};
const send = (method, params = {}, sessionId) =>
  new Promise((done, fail) => {
    const id = nextId++;
    waiting.set(id, { done, fail });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });

try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const run = async (expression) => {
    const result = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  };
  const picture = async () => (await page('Page.captureScreenshot', { format: 'png' })).data;

  await page('Page.enable');
  await page('Emulation.setDeviceMetricsOverride', { width: SCREEN.width, height: SCREEN.height, deviceScaleFactor: SCREEN.scale, mobile: false });
  await page('Page.navigate', { url: APP });
  // The website rises out of the CV and its pictures load.
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const ready = await run(`!!(window.__preview?.map?.shown && window.__preview.map.time - window.__preview.map.shownAt > 4)`);
    if (ready) break;
    if (i === 59) throw new Error(`The no-camera view did not open at ${APP} (is npm run dev running?)`);
  }
  await sleep(1500);

  // No buttons or hints, and the viewpoint turned and moved back.
  await run(`(() => {
    const style = document.createElement('style');
    style.textContent = '.hud { display: none !important; }';
    document.head.append(style);
    const view = window.__preview;
    const target = view.controls.target;
    const offset = view.base.position.clone().sub(target).multiplyScalar(${VIEW.farther});
    const length = offset.length();
    const yaw = Math.atan2(offset.x, offset.z) + ${VIEW.turn} * Math.PI / 180;
    const pitch = Math.atan2(offset.y, Math.hypot(offset.x, offset.z)) + ${VIEW.lower} * Math.PI / 180;
    offset.set(Math.sin(yaw) * Math.cos(pitch) * length, Math.sin(pitch) * length, Math.cos(yaw) * Math.cos(pitch) * length);
    const forward = offset.clone().normalize();
    const screenUp = forward.clone().multiplyScalar(-forward.y).add({ x: 0, y: 1, z: 0 }).normalize();
    target.addScaledVector(screenUp, -${VIEW.down} * length);
    view.base.position.copy(target).add(offset);
    view.controls.update();
    return true;
  })()`);
  await sleep(1500);

  const drawOn = async (hex) => {
    await run(`(() => {
      const view = window.__preview;
      let Color = null;
      view.scene.traverse((object) => { if (!Color && object.material?.color?.isColor) Color = object.material.color.constructor; });
      view.scene.background = new Color(${hex});
      return true;
    })()`);
    await sleep(1000);
    return picture();
  };
  const black = await drawOn(0x000000);
  const white = await drawOn(0xffffff);

  // Colour and see-through from the two pictures, worked out in the page (it has the image tools).
  const webp = await run(`(async () => {
    const load = (data) => new Promise((done) => { const image = new Image(); image.onload = () => done(image); image.src = 'data:image/png;base64,' + data; });
    const [black, white] = await Promise.all([load(${JSON.stringify(black)}), load(${JSON.stringify(white)})]);
    const { width, height } = black;
    const read = (image) => { const canvas = new OffscreenCanvas(width, height); const g = canvas.getContext('2d'); g.drawImage(image, 0, 0); return g.getImageData(0, 0, width, height).data; };
    const b = read(black), w = read(white);
    const out = new ImageData(width, height);
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let i = 0; i < b.length; i += 4) {
      const gap = ((w[i] - b[i]) + (w[i + 1] - b[i + 1]) + (w[i + 2] - b[i + 2])) / 3;
      const alpha = Math.min(1, Math.max(0, 1 - gap / 255));
      for (let c = 0; c < 3; c++) out.data[i + c] = alpha > 0.002 ? Math.min(255, b[i + c] / alpha) : 0;
      out.data[i + 3] = Math.round(alpha * 255);
      if (alpha > 0.02) {
        const p = i / 4, x = p % width, y = (p - x) / width;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    const m = ${PICTURE.margin};
    x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(width - 1, x1 + m); y1 = Math.min(height - 1, y1 + m);
    const full = new OffscreenCanvas(width, height);
    full.getContext('2d').putImageData(out, 0, 0);
    const crop = new OffscreenCanvas(x1 - x0 + 1, y1 - y0 + 1);
    crop.getContext('2d').drawImage(full, -x0, -y0);
    const blob = await crop.convertToBlob({ type: 'image/webp', quality: ${PICTURE.quality} });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { data: btoa(text), width: crop.width, height: crop.height };
  })()`);
  await writeFile(OUT, Buffer.from(webp.data, 'base64'));
  console.log(`Saved ${OUT} (${webp.width} × ${webp.height}). Set the same width and height on .landing-shot in index.html.`);
} finally {
  socket.close();
  chrome.kill();
  await sleep(300);
  await rm(profile, { recursive: true, force: true });
}
