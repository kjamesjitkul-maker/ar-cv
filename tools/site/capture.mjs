// npm run site [-- <the digital CV's folder or address>]
//
// Takes the pictures the website view shows (src/map/site/, James, 19 Dec 2026: "show basically the
// website version of it, so reader can click into each project"). It opens the digital CV in a hidden
// Chrome and saves, into src/assets/site/:
//   - the page at 900 px wide, cut into tiles, with its sticky top bar on its own;
//   - every project's sheet at 480 px wide (the phone layout, so its text reads larger), cut into tiles,
//     with the sheet's bar (title count and close button) on its own;
//   - each project's gallery once per screenshot, so tapping a thumbnail in AR can show that screenshot;
//   - site.json: the sizes, and where every card, link, thumbnail and button is.
// Everything it captures is the public website, which carries no phone number or email address.
// Default source: the live site. Needs Google Chrome (CHROME=<path> to use another) and Node 24.

import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIVE = 'https://kjamesjitkul-maker.github.io/';
const OUT = fileURLToPath(new URL('../../src/assets/site/', import.meta.url));
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** The page: wide enough for the two-column layout, at 1.5 px per CSS px. */
const PAGE = { width: 900, scale: 1.5, tile: 1280, quality: 80 };
/** A project's sheet: the phone layout, at 2 px per CSS px. */
const SHEET = { width: 480, scale: 2, tile: 1024, quality: 80 };
/** The page stops at the end of the contact footer; the hidden "Project details" section below it is left out. */
const PAGE_END = '#contact';

// --- a tiny static server, for a local folder ---

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

async function serve(folder) {
  const root = resolve(folder);
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split(/[?#]/)[0]);
    let file = normalize(join(root, path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
      createReadStream(file).pipe(res);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

// --- Chrome over the DevTools protocol (Node 24 has WebSocket built in) ---

async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'site-capture-'));
  const chrome = spawn(
    CHROME,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--mute-audio', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const wsUrl = await new Promise((done, fail) => {
    let text = '';
    const timer = setTimeout(() => fail(new Error('Chrome did not start')), 20000);
    chrome.stderr.on('data', (chunk) => {
      text += chunk;
      const match = text.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        done(match[1]);
      }
    });
    chrome.on('exit', () => fail(new Error(`Chrome exited: ${text}`)));
  });
  const socket = new WebSocket(wsUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = fail;
  });
  let next = 1;
  const waiting = new Map();
  const listeners = new Set();
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      const { done, fail } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) fail(new Error(`${message.error.message} ${message.error.data ?? ''}`));
      else done(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      const id = next++;
      waiting.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const once = (method) =>
    new Promise((done) => {
      const listener = (message) => {
        if (message.method === method && message.sessionId === sessionId) {
          listeners.delete(listener);
          done(message.params);
        }
      };
      listeners.add(listener);
    });
  const close = async () => {
    socket.close();
    chrome.kill();
    await new Promise((done) => setTimeout(done, 300));
    await rm(profile, { recursive: true, force: true });
  };
  return { page, once, close };
}

async function evaluate(page, expression) {
  const result = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
}

/** Waits for fonts, every picture and two frames. */
const SETTLE = `(async () => {
  document.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; });
  await document.fonts.ready;
  await Promise.all([...document.images].map((img) => img.decode().catch(() => {})));
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  return true;
})()`;

/** No motion, every block shown, nothing that changes between two pictures. */
const STILL_CSS = `
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  .reveal { opacity: 1 !important; transform: none !important; }
  .skip { display: none !important; }
`;

function addStyle(css) {
  return `(() => { const s = document.createElement('style'); s.textContent = ${JSON.stringify(css)}; document.head.append(s); return true; })()`;
}

async function open(page, once, url, { width, scale, height = 1200 }) {
  await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const loaded = once('Page.loadEventFired');
  await page('Page.navigate', { url });
  await loaded;
  await evaluate(page, addStyle(STILL_CSS));
  await evaluate(page, SETTLE);
}

async function shoot(page, file, clip, quality) {
  const { data } = await page('Page.captureScreenshot', {
    format: 'jpeg',
    quality,
    clip: { ...clip, scale: 1 },
    captureBeyondViewport: true,
  });
  await writeFile(join(OUT, file), Buffer.from(data, 'base64'));
  return file;
}

async function tiles(page, prefix, top, width, height, size, quality) {
  const list = [];
  for (let y = 0, i = 0; y < height; y += size, i++) {
    const h = Math.min(size, height - y);
    list.push({ file: await shoot(page, `${prefix}-${i}.jpg`, { x: 0, y: top + y, width, height: h }, quality), y, h });
  }
  return list;
}

/**
 * Every link in a part of the page, in that part's CSS px: [x, y, width, height] and what it does.
 * go: "p:<project>" opens a project, "y:<px>" scrolls to a place on the page, "url:<address>" opens a site,
 * "close" closes the sheet, "thumb:<n>" shows a screenshot.
 */
function linksIn(selector, originSelector, scrollTarget) {
  return `(() => {
    const scope = document.querySelector(${JSON.stringify(selector)});
    const origin = document.querySelector(${JSON.stringify(originSelector)}).getBoundingClientRect();
    const bar = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
    const out = [];
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return [r.left - origin.left, r.top - origin.top, r.width, r.height].map((n) => Math.round(n * 10) / 10);
    };
    const seen = new Set();
    for (const el of scope.querySelectorAll('[data-project], a[href], [data-close], [data-go], .thumbs button')) {
      if (seen.has(el) || el.closest('[aria-hidden="true"]') && !el.matches('[data-project]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      let go = null;
      if (el.matches('[data-project]')) go = 'p:' + el.dataset.project;
      else if (el.matches('[data-go]')) go = 'p:' + el.dataset.go;
      else if (el.matches('[data-close]')) go = 'close';
      else if (el.matches('.thumbs button')) go = 'thumb:' + [...el.parentNode.children].indexOf(el);
      else {
        const href = el.getAttribute('href');
        if (href.startsWith('#')) {
          const target = href === '#top' ? document.body : document.querySelector(href);
          if (!target) continue;
          if (${scrollTarget ? 'true' : 'false'}) go = 'y:' + Math.max(0, Math.round(target.getBoundingClientRect().top + scrollY - (href === '#top' ? 0 : bar)));
          else continue;
        } else go = 'url:' + new URL(href, ${JSON.stringify(LIVE)}).href;
      }
      seen.add(el);
      el.querySelectorAll('*').forEach((child) => seen.add(child));
      out.push({ r: box(el), go });
    }
    return out;
  })()`;
}

/** The sheet, opened for one project and stretched to its full height, flat at the top-left of the page. */
const SHEET_CSS = `
  html { overflow: visible !important; }
  dialog.sheet[open] {
    position: absolute !important; inset: 0 auto auto 0 !important; margin: 0 !important;
    width: ${SHEET.width}px !important; max-width: none !important; height: auto !important; max-height: none !important;
    border-radius: 0 !important; box-shadow: none !important; overflow: visible !important;
  }
  dialog.sheet::backdrop { background: transparent !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
  .sheet-body { overflow: visible !important; max-height: none !important; }
  .icon-btn:focus, .icon-btn:focus-visible, h3:focus { outline: none !important; }
  /* every thumbnail on show, in rows, so each can be tapped */
  .sheet-body .thumbs { flex-wrap: wrap; overflow: visible; gap: 8px; }
  .sheet-body .thumbs button { width: 80px; height: 52px; }
`;

async function main() {
  const source = process.argv[2] ?? LIVE;
  let server = null;
  let base = source;
  if (!/^https?:/.test(source)) {
    ({ server, url: base } = await serve(source));
  }
  if (!base.endsWith('/') && !base.endsWith('.html')) base += '/';
  await mkdir(OUT, { recursive: true });
  for (const name of await readdir(OUT)) {
    if (/\.(jpg|json)$/.test(name)) await rm(join(OUT, name));
  }

  const { page, once, close } = await launch();
  try {
    await page('Page.enable');
    await page('Runtime.enable');

    // --- the page ---
    console.log(`page from ${base}`);
    await open(page, once, base, PAGE);
    const pageInfo = await evaluate(
      page,
      `(() => {
        scrollTo(0, 0);
        const bar = document.querySelector('.topbar').getBoundingClientRect();
        const end = document.querySelector(${JSON.stringify(PAGE_END)}).getBoundingClientRect();
        return { bar: Math.round(bar.height), height: Math.ceil(end.bottom + scrollY) };
      })()`,
    );
    const pageLinks = await evaluate(page, linksIn('main', 'body', true));
    const contactLinks = await evaluate(page, linksIn('#contact', 'body', true));
    const barLinks = await evaluate(page, linksIn('.topbar', '.topbar', true));
    const barFile = await shoot(page, 'bar.jpg', { x: 0, y: 0, width: PAGE.width, height: pageInfo.bar }, 88);
    await evaluate(page, addStyle('.topbar { visibility: hidden !important; }'));
    const pageTiles = await tiles(page, 'page', 0, PAGE.width, pageInfo.height, PAGE.tile, PAGE.quality);
    console.log(`  ${pageInfo.height} px tall, ${pageTiles.length} tiles, ${pageLinks.length + contactLinks.length + barLinks.length} links`);

    // --- the projects, in page order ---
    const ids = await evaluate(
      page,
      `(() => { const seen = []; document.querySelectorAll('[data-project]').forEach((a) => {
        const id = a.dataset.project; if (!seen.includes(id) && document.getElementById('p-' + id)) seen.push(id); }); return seen; })()`,
    );
    const projects = {};
    await open(page, once, base, { width: SHEET.width, scale: SHEET.scale, height: 900 });
    await evaluate(page, addStyle(SHEET_CSS));
    for (const id of ids) {
      await evaluate(
        page,
        `(async () => {
          const d = document.querySelector('dialog.sheet');
          if (d.open) {
            d.close(); // the site puts the last project back in its close event, which comes a moment later
            await new Promise((done) => setTimeout(done, 60));
          }
          document.querySelector('[data-project="${id}"]').click();
          if (!d.open) throw new Error('the sheet did not open for ${id}');
          return true;
        })()`,
      );
      await evaluate(page, SETTLE);
      // The gallery's screenshots have different shapes and captions: give it the height of its tallest
      // one, so swapping screenshots in AR never moves what comes after it.
      await evaluate(
        page,
        `(async () => {
          document.getElementById('gallery-fit')?.remove();
          const g = document.querySelector('.sheet-body .gallery');
          if (!g || !(g._count > 1)) return 0;
          let main = 0, caption = 0;
          for (let i = 0; i < g._count; i++) {
            g._show(i);
            await g.querySelector('.main img').decode().catch(() => {});
            main = Math.max(main, g.querySelector('.main').getBoundingClientRect().height);
            caption = Math.max(caption, g.querySelector('figcaption').getBoundingClientRect().height);
          }
          const s = document.createElement('style');
          s.id = 'gallery-fit';
          s.textContent = '.sheet-body .gallery .main { height: ' + Math.ceil(main) + 'px; }'
            + '.sheet-body .gallery .main img { height: 100%; max-height: none; }'
            + '.sheet-body .gallery figcaption { min-height: ' + Math.ceil(caption) + 'px; }';
          document.head.append(s);
          g._show(0);
          return main;
        })()`,
      );
      await evaluate(page, SETTLE);
      const info = await evaluate(
        page,
        `(() => {
          document.activeElement?.blur?.();
          const sheet = document.querySelector('dialog.sheet').getBoundingClientRect();
          const bar = document.querySelector('.sheet-bar').getBoundingClientRect();
          const body = document.querySelector('.sheet-body').getBoundingClientRect();
          const gallery = document.querySelector('.sheet-body .gallery');
          const g = gallery?.getBoundingClientRect();
          return {
            title: document.getElementById('p-${id}').dataset.title,
            sheetTop: sheet.top + scrollY,
            bar: Math.round(bar.height),
            bodyTop: body.top + scrollY,
            height: Math.ceil(body.height),
            count: gallery?._count ?? 0,
            gallery: g ? [g.left - body.left, g.top - body.top, g.width, g.height].map((n) => Math.round(n)) : null,
          };
        })()`,
      );
      const links = await evaluate(page, linksIn('.sheet-body', '.sheet-body', false));
      const sheetBarLinks = await evaluate(page, linksIn('.sheet-bar', '.sheet-bar', false));
      const bar = await shoot(page, `${id}-bar.jpg`, { x: 0, y: info.sheetTop, width: SHEET.width, height: info.bar }, 88);
      const sheetTiles = await tiles(page, id, info.bodyTop, SHEET.width, info.height, SHEET.tile, SHEET.quality);
      let gallery = null;
      if (info.gallery && info.count > 1) {
        const [gx, gy, gw, gh] = info.gallery;
        const files = [];
        for (let i = 0; i < info.count; i++) {
          await evaluate(page, `(() => { document.querySelector('.sheet-body .gallery')._show(${i}); return true; })()`);
          await evaluate(page, SETTLE);
          const now = await evaluate(page, `(() => { const r = document.querySelector('.sheet-body .gallery').getBoundingClientRect(); return [r.width, r.height]; })()`);
          if (Math.abs(now[1] - gh) > 1) throw new Error(`${id}: the gallery changes height (${gh} to ${now[1]}) between screenshots`);
          files.push(i === 0 ? null : await shoot(page, `${id}-g${i}.jpg`, { x: gx, y: info.bodyTop + gy, width: gw, height: gh }, SHEET.quality));
        }
        await evaluate(page, `(() => { document.querySelector('.sheet-body .gallery')._show(0); return true; })()`);
        gallery = { r: info.gallery, files };
      }
      projects[id] = {
        title: info.title,
        width: SHEET.width,
        height: info.height,
        scale: SHEET.scale,
        bar: { file: bar, height: info.bar, links: sheetBarLinks },
        tiles: sheetTiles,
        links,
        gallery,
      };
      console.log(`  ${id}: ${info.height} px, ${sheetTiles.length} tiles, ${info.count} screenshots, ${links.length} links`);
    }

    const site = {
      note: 'Made by tools/site/capture.mjs (npm run site). Sizes and boxes in CSS px; pictures at "scale" px per CSS px.',
      base: LIVE,
      page: {
        width: PAGE.width,
        height: pageInfo.height,
        scale: PAGE.scale,
        bar: { file: barFile, height: pageInfo.bar, links: barLinks },
        tiles: pageTiles,
        links: [...pageLinks, ...contactLinks],
      },
      order: ids,
      projects,
    };
    await writeFile(join(OUT, 'site.json'), JSON.stringify(site, null, 1) + '\n');
    console.log(`wrote ${Object.keys(projects).length} projects to src/assets/site/`);
  } finally {
    await close();
    server?.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
