# AR CV

A printed one-page CV that turns into a small augmented reality experience. Scan the QR code on the paper, point the phone at the page, and a 3D mind map of the work floats above it. It runs in the phone's browser, with nothing to install.

Built with Vite + TypeScript, three.js and MindAR, and hosted on GitHub Pages: https://kjamesjitkul-maker.github.io/ar-cv/

## Status

Phase 0 (set-up): a check page that confirms the deploy works and that a phone can run the AR parts. The camera is not used yet.

The page checks, in order: HTTPS, the camera API, WebGL, loading three.js, rendering speed, loading MindAR, and one run of MindAR's tracking engine on a generated test image.

## Run it locally

Needs Node 24 (see `.nvmrc`).

```bash
npm install
```

```bash
npm run dev
```

`npm run build` type-checks and builds into `dist/`; `npm run preview` serves that build.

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

[MindAR issue #581](https://github.com/hiukim/mind-ar-js/issues/581) reports MindAR 1.2.5 failing on iOS 27 with "Failed to link vertex and fragment shaders". The tracking engine row on the Phase 0 page shows whether a phone is affected.
