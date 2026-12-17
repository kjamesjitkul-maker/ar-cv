# AR CV: notes for Claude Code

## Working rules

- The full project brief is `BRIEF.md` in the project root. It is git-ignored on purpose, so it exists only on James's machine. Read it fully before starting work.
- Build in the phases from the brief. At the end of each phase, stop, tell James what to test on his iPhone, and wait for his go.
- Do not change a decision marked **Decided** in the brief without asking James first.
- This repo is public (GitHub Pages on the free plan). Never commit anything private or confidential, and check new card text with James before it goes in.
- Personal files (the CV PDF, printouts, test sheets) go in the git-ignored `private/` folder.

## Status

- Phase 0 (set-up): done. Live at https://kjamesjitkul-maker.github.io/ar-cv/. Passed on James's iPhone 16 on 2026-12-15, opened from a Camera QR scan: all seven checks green, including the tracking engine self-test.
- Phase 1 (tracking test plus the whole AR shell): built on 2026-12-15 and tested in the browser with the simulated camera (`?fakecam`).
- James's iPhone test of the live brain (2026-12-16): pinch to zoom smooth; taps worked; the 2× start size too small; jittery or lost when he stepped back; and he wanted to move the map with his finger. Since then the camera asks for 1280 × 720 instead of MindAR's 640 × 480 (`?res=`), and one finger turns the map (`map.drag`). Neither is tried on the iPhone yet.
- New direction (James, 2026-12-16): no special printout. His normal CV, open on a laptop or printed, carries a big QR code; the app tracks the CV itself, and an exact copy of the page comes out of it towards the reader, bigger, like a 3D film. He dropped the brain for it. This is the 3D CV in `src/map/cv/`, the default look; `?map=cv-wall` and `?map=cv-holo` are two variations, and the mind maps stay reachable with `?map=` (crown, brain, synapse, hologram, tree, galaxy, orbits). Design and numbers: `src/map/NOTES.md`.
- The phone number and email address are blanked in every public copy of the CV (James, 2026-12-16); everything else on the CV may be public. `npm run cv` makes the pictures from `private/cv.pdf` and refuses to write if either can still be read (`docs/make-target.md`).
- The 3D CV was built and tested with the simulated camera on 2026-12-16 (`03e3778`, branch `claude/modest-yonath-6c3526`) and, at James's go, merged to `main` and deployed on 2026-12-17. The live site now tracks the plain CV, so the old brain-era test sheet no longer works with it.
- James's iPhone test of the live 3D CV (2026-12-17): the copy comes out ("very nice") but was very shaky; he wants it to "just be there" and not react to every shake, and the QR code on the CV itself. Since then: the CV carries the site's QR code in place of REFERENCE (`npm run qr`), and the pictures and the tracking target are made from that CV. A first hold that followed real moves (now `?hold=follow`) was never live: James tested the live site again, still saw the old shaking, and asked "Can't you just make it so that it comes out and stay still?" So now the copy settles in for 0.5 s after the CV is found and then stays exactly where it is on the screen until the CV is found again after being lost (`src/ar/steady.ts`, `config.steady`); it no longer sways, bobs or breathes. Tested with the simulated camera, then, at James's go, merged to `main` and deployed on 2026-12-17 (`a01db5b`); not yet tried on the iPhone.
- The brain's card drafts stay in the git-ignored `private/content.ts` (dev server only). The 3D CV does not use cards: the CV is the content, so the drafts' open questions matter only if the brain comes back.
- Open decisions for James: the copy's start size (`?size=`); which look (pop-out, wall or hologram); the QR label's font (Rockwell, as the CV's Sanchez is not installed); whether the phone and email icons stay next to the blanked text; whether to delete the mind-map concepts; and whether the copy stays on screen when the CV leaves the camera, using the phone's motion sensors (that changes the Decided "page lost" rule and adds a second permission prompt).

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
- `src/map/index.ts` reads `?map=` and loads only the chosen look's files; no id or an unknown one gives the 3D CV (`cv`).
- The 3D CV samples `src/assets/cv/page.png` as stored sRGB (`NoColorSpace`) and its shaders write sRGB straight out, so the copy matches the page exactly: never add three's colour-space conversion to them. Its rest pose follows the phone for the first 1.3 s after the CV is found, because MindAR's first pose is rough.
- The contract grew three optional parts on 2026-12-16: `drag()` (one finger, AR only), `view` (the no-camera view's framing) and `holding` (a section brought close stays after the page is lost, and taps still reach the map). `MapFrame.scale` gives the map scale each frame.
- `?fakecam=screen` films the CV upright on a laptop screen instead of flat on a desk. Demo recordings use a virtual clock (git-ignored `.claude/record-cv.mjs`).
- After a build, also search `dist/` for the phone number and email address in `private/cv.pdf`: neither may appear.
- `private/content.ts` (git-ignored) replaces the placeholder content on the dev server only (`src/content/local.ts`, behind `import.meta.env.DEV`). After a build, search `dist/` for a few words of the drafts: none may appear.
- In Claude's hidden browser pane the page runs at 1 to 3 frames a second and MindAR takes one to two minutes to start. Drive animations on a virtual clock when recording a demo.
- The CV's pictures and its target: `npm run qr` (the QR code onto `private/cv-original.pdf`, Word's export, giving `private/cv.pdf`), `npm run cv`, then `/tools/target-lab.html?auto` on the dev server, then Save (docs/make-target.md). `?auto&save` saves on its own, and Vite then reloads the lab, which runs again: open it without `save` afterwards.
- MindAR's pose is noisy in very different ways (measured 2026-12-17, simulated camera held still in a trembling hand): across the view within 1 % of the distance, the roll in the page's plane within 2°, depth up to 11 %, and the page's tilt up to 28°, often in bursts of 1 to 2 s (the tracker cannot tell which way a page seen nearly straight on is tilted). By default `src/ar/steady.ts` settles in for 0.5 s after the sheet is found and then freezes the shown pose until the next find after a loss; `?hold=follow` averages and thresholds each part on its own instead and keeps the tilt relative to the line of sight; `?hold=off` is the old smoothing. `config.steady` has the numbers. The map's rest pose must keep settling a little longer than the freeze (cv-map's SETTLE_AGAIN 0.6 s, and 1.3 s the first time), so it is worked out against the frozen pose. `.claude/shake-test.mjs` (git-ignored) measures it in the app on `?fakecam=screen`, with optional phone turns and steps back.

## Commands

- `npm run dev`, `npm run build` (type-check and build), `npm run preview`, `npm run typecheck`, `npm run qr` (the QR code onto the CV, on a Mac), `npm run cv` (the CV's pictures, on a Mac).
- Node 24, from `.nvmrc`. CI installs with `npm ci --ignore-scripts`.
