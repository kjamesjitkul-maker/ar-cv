# AR CV: notes for Claude Code

## Working rules

- The full project brief is `BRIEF.md` in the project root. It is git-ignored on purpose, so it exists only on James's machine. Read it fully before starting work.
- Build in the phases from the brief. At the end of each phase, stop, tell James what to test on his iPhone, and wait for his go.
- Do not change a decision marked **Decided** in the brief without asking James first.
- This repo is public (GitHub Pages on the free plan). Never commit anything private or confidential, and check new card text with James before it goes in.

## Status

- Phase 0 (set-up): deployed to https://kjamesjitkul-maker.github.io/ar-cv/. Waiting for James's iPhone test at the gate.

## Technical notes

- `three` is pinned to 0.161.0 because mind-ar 1.2.5 imports `sRGBEncoding`, which three removed in 0.162.0. Never move three or @types/three past 0.161.x.
- Import MindAR from `mind-ar/dist/mindar-image-three.prod.js`, never bare `mind-ar`. Types are in `src/types/mind-ar.d.ts`.
- `stubs/canvas` plus `overrides` in package.json replace mind-ar's unused `canvas@2`, which cannot install on Node 24. Keep mind-ar's other dependencies: the build needs `node-fetch` (via @tensorflow/tfjs) to resolve.
- `base: './'` in vite.config.ts. Import runtime files (for example the .mind target with `?url`) instead of building URLs from `import.meta.env.BASE_URL`. Vite dev and preview answer a wrong path with index.html and status 200, so check the content type when fetching the .mind file; a bad .mind file makes MindAR's `start()` hang.
- MindARThree sets the pixel ratio to `devicePixelRatio` (3 on an iPhone 16); cap it at 2 after construction. Only call `stop()` after `start()` has resolved. One three.js warning about `outputEncoding` is expected.
- MindAR issue #581: tracking may fail on iOS 27 ("Failed to link vertex and fragment shaders"). `src/ar/engine-check.ts` tests this without the camera.
- The `fs`/`buffer`/`util` "externalized for browser compatibility" build warnings are expected.

## Commands

- `npm run dev`, `npm run build` (type-check and build), `npm run preview`, `npm run typecheck`.
- Node 24, from `.nvmrc`. CI installs with `npm ci --ignore-scripts`.
