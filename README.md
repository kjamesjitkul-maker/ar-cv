# AR CV

A printed one-page CV that turns into a small augmented reality experience. Scan the QR code on the paper, point the phone at the page, and a 3D mind map of the work floats above it. It runs in the phone's browser, with nothing to install.

Built with Vite + TypeScript, three.js and MindAR, and hosted on GitHub Pages: https://kjamesjitkul-maker.github.io/ar-cv/

## Status

Phase 1: the whole AR pipeline works end to end with a placeholder 3D map. Scan the QR code on the printed sheet, tap **Start AR**, point the phone at the sheet, and the map grows out of the paper. Taps open placeholder cards. Without a camera, the same map shows on a virtual sheet.

The real 3D map is designed separately from `docs/map-design-brief.md` and plugs in as described in `docs/map-export.md`. The printed sheet and its tracking target are rebuilt as described in `docs/make-target.md`.

### Address bar switches

| Switch | What it does |
| --- | --- |
| `?preview` | Opens the no-camera view straight away |
| `?debug` | Draws the sheet outline, the axes and the map's allowed space, and shows frame rate and draw calls |
| `?check` | The diagnostics page from Phase 0: HTTPS, camera API, WebGL, three.js, rendering speed, MindAR and its tracking engine |
| `?mincf=` `?beta=` | MindAR's smoothing filter (defaults 0.0005 and 1000) |
| `?smooth=` | How quickly the map follows the tracked sheet, per second (default 14) |
| `?face=` | 0 keeps the map fixed on the paper (default), 1 turns it to face the phone |
| `?size=` | How big the map is over the sheet when a view opens: 1 is the size it was designed at, 2 the default, 0.5 to 6 allowed. In AR, a two-finger pinch then resizes it within that range |
| `?fakecam` | `npm run dev` only: a simulated camera filming the sheet; `?fakecam=denied` and `?fakecam=none` simulate a refused or missing camera |

### Code map

| Path | What it is |
| --- | --- |
| `src/main.ts`, `src/app.ts` | Start-up, the landing card, switching views, cards and history |
| `src/ar/session.ts` | The AR view: MindAR, smoothing, sheet found and lost, taps |
| `src/fallback/viewer.ts` | The no-camera view |
| `src/stage/map-contract.ts` | The interface between the app and the 3D map |
| `src/map/` | The 3D map (a placeholder for now) |
| `src/ui/` | The HTML card and messages |
| `src/config.ts` | Every tunable number |
| `tools/sheet/make-sheet.swift` | Makes the printable sheet (macOS) |
| `tools/target-lab.html` | Compiles and stress-tests the tracking target (dev server only) |

## Run it locally

Needs Node 24 (see `.nvmrc`).

```bash
npm install
```

```bash
npm run dev
```

`npm run build` type-checks and builds into `dist/`; `npm run preview` serves that build. `npm run sheet` makes the printable sheet (see `docs/make-target.md`).

## Deploys

Every push to `main` runs `.github/workflows/deploy.yml`, which builds the site and publishes it to GitHub Pages. One-time set-up: in the repo's Settings → Pages, set Source to "GitHub Actions".

The page shows the commit it was built from. GitHub Pages caches pages for up to 10 minutes, so this tells you when a new deploy is live.

## Pinned versions

| Package | Version | Why |
| --- | --- | --- |
| mind-ar | 1.2.5 | Latest release (January 2024). |
| three | 0.161.0 | Newest three.js that MindAR 1.2.5 works with. MindAR imports `sRGBEncoding`, which three.js removed in 0.162.0, so any newer three.js fails the build. |
| @types/three | 0.161.2 | Types for three 0.161. |
| vite | 8.4.3 | |
| typescript | 7.0.2 | |

`mind-ar` lists `canvas@2` as a dependency for its Node.js tools. The browser build never uses it, and `canvas@2` cannot install on Node 24, so `stubs/canvas` replaces it through `overrides` in `package.json`. The `@vitejs/plugin-basic-ssl` override stops npm from nesting a second, unused copy of Vite inside `mind-ar`.

The build prints three expected warnings that `fs`, `buffer` and `util` were "externalized for browser compatibility". They come from Node.js code paths in MindAR's bundled TensorFlow.js that never run in a browser.

## Known risk

[MindAR issue #581](https://github.com/hiukim/mind-ar-js/issues/581) reports MindAR 1.2.5 failing on iOS 27 with "Failed to link vertex and fragment shaders". The tracking engine row on the `?check` page shows whether a phone is affected. If the engine fails to start, the app falls back to the no-camera view.
