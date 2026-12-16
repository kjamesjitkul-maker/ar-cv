# AR CV: notes for Claude Code

## Working rules

- The full project brief is `BRIEF.md` in the project root. It is git-ignored on purpose, so it exists only on James's machine. Read it fully before starting work.
- Build in the phases from the brief. At the end of each phase, stop, tell James what to test on his iPhone, and wait for his go.
- Do not change a decision marked **Decided** in the brief without asking James first.
- This repo is public (GitHub Pages on the free plan). Never commit anything private or confidential, and check new card text with James before it goes in.
- Personal files (the CV PDF, printouts, test sheets) go in the git-ignored `private/` folder.

## Status

- Phase 0 (set-up): done. Live at https://kjamesjitkul-maker.github.io/ar-cv/. Passed on James's iPhone 16 on 2026-12-15, opened from a Camera QR scan: all seven checks green, including the tracking engine self-test.
- Phase 1 (tracking test plus the whole AR shell): built on 2026-12-15 and tested in the browser with the simulated camera (`?fakecam`). Waiting for James's iPhone test with the printed sheet (`private/ar-sheet.pdf`).
- The 3D map is built and lives in `src/map/` (made in separate sessions from `docs/map-design-brief.md`). Its design, measurements and open questions are in `src/map/NOTES.md`. `?map=<id>` picks one of seven looks: the crown (glass bubbles round the photo, the brief's Decided design, still the default) or one of six concepts: `brain`, `synapse`, `hologram`, `tree`, `galaxy`, `orbits`.
- James chose the brain (2026-12-15): a see-through brain of glowing dots, with the CV in three parts to dive into (Background, Obsessions, What's next), up to 15 items and at most 6 per part. James agreed to the three Decided points it changes; they are listed in `src/map/NOTES.md`. Try it with `?map=brain` in AR or `?preview&map=brain` without the camera.
- Map size (James, 2026-12-16): the map shows at 2× its designed size, and in AR a two-finger pinch resizes it from 0.5× to 6×. See the technical notes.
- Content: the repo and the live site show placeholder labels only ("Obsessions 1" and so on). James's own labels and card drafts are in the git-ignored `private/content.ts` and show only on the dev server until he approves them.
- All of the above is on `main` and live since 2026-12-16 (`557ce45`). Not yet tried on James's iPhone: the brain, the bigger size and the pinch.
- Open decisions for James: the start size; whether the brain replaces the crown as the default (the printed sheet's QR code opens the default); approving the card text; and whether the map stays on screen when the sheet leaves the camera, using the phone's motion sensors (that changes the Decided "page lost" rule and adds a second permission prompt).

## Technical notes

- `three` is pinned to 0.161.0 because mind-ar 1.2.5 imports `sRGBEncoding`, which three removed in 0.162.0. Never move three or @types/three past 0.161.x.
- Import MindAR from `mind-ar/dist/mindar-image-three.prod.js`, never bare `mind-ar`. Types are in `src/types/mind-ar.d.ts`.
- `stubs/canvas` plus `overrides` in package.json replace mind-ar's unused `canvas@2`, which cannot install on Node 24. Keep mind-ar's other dependencies: the build needs `node-fetch` (via @tensorflow/tfjs) to resolve.
- `base: './'` in vite.config.ts. Import runtime files (for example the .mind target with `?url`) instead of building URLs from `import.meta.env.BASE_URL`. Vite dev and preview answer a wrong path with index.html and status 200, so check the content type when fetching the .mind file; a bad .mind file makes MindAR's `start()` hang.
- MindARThree sets the pixel ratio to `devicePixelRatio` (3 on an iPhone 16); cap it at 2 after construction. Only call `stop()` after `start()` has resolved. One three.js warning about `outputEncoding` is expected.
- MindAR issue #581: tracking may fail on iOS 27 ("Failed to link vertex and fragment shaders"). `src/ar/engine-check.ts` tests this without the camera.
- The `fs`/`buffer`/`util` "externalized for browser compatibility" build warnings are expected.
- The app and the 3D map meet only at `src/stage/map-contract.ts`. The map imports nothing else from the app; the app places, smooths and turns `map.root`.
- The app also sizes the map (James, 16 Dec 2026: "bigger, filling the room"): `config.mapScale` (default 2, `?size=`) scales a group round `map.root` about the sheet's centre, in AR and in the no-camera view. In AR a two-finger pinch (`src/stage/pinch.ts`) resizes it between `config.zoom.min` and `max`; the no-camera view keeps OrbitControls' own pinch, which moves the camera. A second finger cancels a tap. The map's own numbers stay in map units.
- MindAR's `start()` hangs for ever if the target fails to load, and it hides why the camera failed. `src/ar/session.ts` therefore preloads the target as a checked object URL, wraps `getUserMedia` during start to read the error name, and fails start on an unhandled rejection or 30 s after the camera opens.
- MindAR's `stop()` leaves its worker running; the session terminates it. Each view creates its own WebGLRenderer and forces context loss when closed (iOS limits WebGL contexts).
- `?fakecam` (src/dev/fake-camera.ts) is loaded only under `import.meta.env.DEV`; check that the production build contains no "fakecam".
- `src/map/index.ts` reads `?map=` and loads only the chosen concept's file; no id or an unknown one gives the crown.
- `private/content.ts` (git-ignored) replaces the placeholder content on the dev server only (`src/content/local.ts`, behind `import.meta.env.DEV`). After a build, search `dist/` for a few words of the drafts: none may appear.
- In Claude's hidden browser pane the page runs at 1 to 3 frames a second and MindAR takes one to two minutes to start. Drive animations on a virtual clock when recording a demo.
- The sheet and its target: `npm run sheet`, then `/tools/target-lab.html?auto` on the dev server, then Save (docs/make-target.md).

## Commands

- `npm run dev`, `npm run build` (type-check and build), `npm run preview`, `npm run typecheck`.
- Node 24, from `.nvmrc`. CI installs with `npm ci --ignore-scripts`.
