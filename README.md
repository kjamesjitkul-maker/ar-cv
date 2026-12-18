# AR CV

A one-page CV that comes out of the page. Scan the QR code on the CV, open on a laptop or printed, point the phone at the page, and an exact 3D copy of it peels off, grows and comes apart in layers towards you, like a 3D film. Tap a section to bring it close enough to read. It runs in the phone's browser, with nothing to install.

Built with Vite + TypeScript, three.js and the 8th Wall engine (MindAR as a fallback), and hosted on GitHub Pages: https://kjamesjitkul-maker.github.io/ar-cv/

## Status

The AR pipeline works end to end. Tap **Start AR**, point the phone at the CV, and the 3D copy comes out of it (`src/map/cv/`); one finger turns it, two fingers resize it, and a tap brings a section close. Without a camera, the same copy shows above a virtual page. The phone number and email address are blanked in every public copy of the CV.

Earlier designs, 3D mind maps from `docs/map-design-brief.md`, are still there to compare with `?map=`. The CV's pictures and its tracking target are rebuilt as described in `docs/make-target.md`.

### Address bar switches

| Switch | What it does |
| --- | --- |
| `?preview` | Opens the no-camera view straight away |
| `?engine=mindar` | Uses the old MindAR view instead of the 8th Wall engine |
| `?world=0` | 8th Wall without room tracking: the copy follows the CV instead of staying put in the room |
| `?anchor=` | How far (×) the CV must seem to move before the copy follows it in the room (default 1) |
| `?map=` | The look: `cv` (default, the copy comes apart in depth), `cv-wall` (its sections spread into a curved wall), `cv-holo` (a glowing hologram); or one of the earlier mind maps: `crown`, `brain`, `synapse`, `hologram`, `tree`, `galaxy`, `orbits` |
| `?debug` | Draws the sheet outline, the axes and the map's allowed space, and shows frame rate, draw calls and the camera's picture size |
| `?res=` | The camera picture MindAR tracks in: `720` (1280 × 720, the default), `1080`, or `480` (the browser's own default) |
| `?check` | The diagnostics page from Phase 0: HTTPS, camera API, WebGL, three.js, rendering speed, MindAR and its tracking engine |
| `?mincf=` `?beta=` | MindAR's smoothing filter (defaults 0.0005 and 1000) |
| `?smooth=` | How quickly the map follows the tracked sheet, per second (default 14) |
| `?face=` | 0 keeps the map fixed on the paper (default), 1 turns it to face the phone |
| `?size=` | How big the map is when a view opens: 2 is the default (the 3D CV is then 1.1 times as wide as the page), 0.5 to 6 allowed. In AR, a two-finger pinch then resizes it within that range |
| `?fakecam` | `npm run dev` only: a simulated camera filming the CV on a desk; `?fakecam=screen` films it on a laptop screen; `?fakecam=denied` and `?fakecam=none` simulate a refused or missing camera |

### Code map

| Path | What it is |
| --- | --- |
| `src/main.ts`, `src/app.ts` | Start-up, the landing card, switching views, cards and history |
| `src/ar/session-xr.ts` | The AR view (default): the 8th Wall engine tracks the room and the CV; taps, pinch |
| `src/ar/world-hold.ts` | Fixes the CV's place in the room once it is found |
| `src/ar/session.ts` | The fallback AR view on MindAR |
| `src/fallback/viewer.ts` | The no-camera view |
| `src/stage/map-contract.ts` | The interface between the app and the 3D map |
| `src/map/` | The 3D map: the 3D CV in `cv/`, the earlier mind maps beside it (notes in `src/map/NOTES.md`) |
| `src/ui/` | The HTML card and messages |
| `src/config.ts` | Every tunable number |
| `tools/cv/make-cv.swift` | Makes the CV's pictures from the PDF, with the phone number and email blanked (macOS) |
| `tools/target-lab.html` | Compiles and stress-tests the tracking target (dev server only) |

## Run it locally

Needs Node 24 (see `.nvmrc`).

```bash
npm install
```

```bash
npm run dev
```

`npm run build` type-checks and builds into `dist/`; `npm run preview` serves that build. `npm run qr` puts the QR code on the CV and `npm run cv` makes the CV's pictures (see `docs/make-target.md`).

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

## Fonts

Sanchez (the CV's heading font) and Geist come from `@fontsource/sanchez` and `@fontsource-variable/geist`, under the SIL Open Font License 1.1, and are bundled with the build.

## The AR engine's licence

The 8th Wall engine binary (`@8thwall/engine-binary`) is © 2026 Niantic Spatial, Inc., used under its licence (https://github.com/8thwall/engine/blob/main/LICENSE), which comes with no warranty. The build ships the licence as `xr/LICENSE.txt`, and the landing card credits the engine.
