# Delivering the 3D map

This guide is for the session that designs the 3D map from `docs/map-design-brief.md`. It says exactly what to hand back so the map drops into the AR app without changes elsewhere. The design brief says what the map should look like; this guide says how it must plug in.

## In short

- Deliver one folder, `src/map/`, that replaces the placeholder map in the repo. Its `index.ts` exports `createMap`.
- Code against the interface in `src/stage/map-contract.ts` (copied below). Change nothing outside `src/map/`.
- Use three.js 0.161.0 and nothing else.
- Check your work in the app's no-camera view (`?preview&debug`) and with the simulated camera (`?fakecam&debug`) before you hand it back.

## How the app and the map split the work

The app (already built) owns the camera, the tracking, deciding when the sheet is found and lost, smoothing the movement, placing the map on the sheet, the `followStrength` turn, telling taps from drags, the HTML cards and browser history, the no-camera view and the lights.

The map owns everything drawn above the paper: the centre photo, the nodes, the lines, their look, and their animations. It also answers which node a tap ray hit, and brings one node forward when its card is open.

Files you will meet in the repo, all owned by the app:

| Path | What it is |
| --- | --- |
| `src/stage/map-contract.ts` | The interface between the app and the map |
| `src/stage/space.ts` | Map space helpers, the lights, the `?debug` helpers |
| `src/ar/session.ts` | The AR view (MindAR, smoothing, found and lost, taps) |
| `src/fallback/viewer.ts` | The no-camera view |
| `src/content/placeholder.ts` | Placeholder content: "James" and 12 generic nodes |
| `src/map/index.ts` | The placeholder map. Yours replaces this folder. |

## The interface

This is `src/stage/map-contract.ts` as it stands today. If it ever differs from the file in the repo, the file wins.

```ts
// The seam between the AR app and the 3D map.
//
// The app owns the camera, tracking, the sheet found and lost events, the
// no-camera view, tapping and the HTML cards. The map module owns everything
// drawn above the paper. The map is designed separately (docs/map-design-brief.md)
// and delivered as a folder that replaces src/map/ (docs/map-export.md). Its
// src/map/index.ts must export `createMap`, typed as CreateMap below.

import type { Camera, Object3D, Raycaster, WebGLRenderer } from 'three';

/** The five categories. Each gets a faint tint. */
export type MapCategory = 'work' | 'research' | 'founder' | 'education' | 'extra';

export interface MapNodeContent {
  /** Stable id, used for tapping and for the card. */
  id: string;
  /** Two or three words. */
  label: string;
  category: MapCategory;
  /** Optional thumbnail (WebP), as a URL the app has already resolved. */
  thumb?: string;
}

export interface MapContent {
  /** The centre: James's photo and the label under it. */
  centre: { label: string; photo?: string };
  /** In CV order, which is also the order the cards browse in. At most 12. */
  nodes: MapNodeContent[];
}

export interface MapContext {
  /** 'ar': drawn over the camera, pinned to the printed sheet. 'preview': the no-camera view, on a virtual sheet. */
  mode: 'ar' | 'preview';
  /** The renderer that will draw the map, for example to read renderer.capabilities. Do not change its settings. */
  renderer: WebGLRenderer;
  content: MapContent;
  /** True when the reader's system asks for reduced motion: no idle motion, and fades instead of zooms. */
  reducedMotion: boolean;
}

export interface MapFrame {
  /** Seconds since the previous frame, at most 0.1. */
  dt: number;
  /** Seconds since the app started drawing this map. */
  time: number;
  /** The camera drawing this frame. Turn the photo and the labels towards its world position. */
  camera: Camera;
}

/** The id pick() returns, and focus() accepts, for the photo in the centre. */
export const CENTRE_ID = 'centre';

export interface MapModule {
  /**
   * Everything the map draws, in map space:
   * - origin at the centre of the printed sheet, on the paper;
   * - +X towards the sheet's right edge, +Y up out of the paper, +Z towards its bottom edge;
   * - 1 unit = the sheet's width (21 cm on A4), so the sheet spans x -0.5 to 0.5 and z -0.707 to 0.707.
   * +Z (the reader's side) is the map's front: with followStrength 1 the app keeps it towards the phone.
   * The app places root on the tracked sheet. Animate root's children, not root itself.
   */
  readonly root: Object3D;
  /**
   * The sheet was found. first is true the first time this map is shown: play the full grow-in.
   * false means it was found again after being lost: a short fade back in is enough.
   * The no-camera view calls show(true) once, as soon as it opens.
   */
  show(first: boolean): void;
  /** The sheet was lost (the app has already held still for 0.5 s), or the view is closing: fade out. */
  hide(): void;
  /** Called every frame before drawing, also while hidden. Keep it cheap: no allocations. */
  update(frame: MapFrame): void;
  /** Tapping: the id of the node this ray hits (CENTRE_ID for the photo), or null. Use generous invisible hit areas. */
  pick(raycaster: Raycaster): string | null;
  /** Bring one node forward and dim the rest (id), or return to normal (null). The app shows the HTML card. */
  focus(id: string | null): void;
  /** Optional. Desktop no-camera view only: the node under the mouse pointer (as pick() found it), or null. Light it up slightly. */
  hover?(id: string | null): void;
  /** Free every geometry, material and texture. */
  dispose(): void;
}

export type CreateMap = (context: MapContext) => MapModule | Promise<MapModule>;
```

### When the app calls what

| Call | When |
| --- | --- |
| `createMap(context)` | Once per view: when AR starts, or when the no-camera view opens. In AR the camera opens only after it resolves, so keep any loading short (under about 1 s on a phone). |
| `show(true)` | The first time the sheet is found. In the no-camera view, at once. Play the full grow-in. |
| `show(false)` | The sheet was found again after being lost. A short fade back in. |
| `hide()` | 0.5 s after the sheet was lost (the app holds the map still for that time). Fade out. It can be followed by `show(false)` at any moment, even mid-fade: carry on from the current state, without a flash. |
| `update(frame)` | Every frame, also while hidden. No allocations here: reuse vectors and arrays. |
| `pick(raycaster)` | When the reader taps. Return the node id, `CENTRE_ID` for the photo, or `null` for empty space or while faded out. |
| `focus(id)` | A card opened, or the reader browsed to another card. `focus(null)` when the card closes. |
| `hover(id)` | Optional. Only in the no-camera view with a mouse: the node under the pointer, or `null`. Light it up slightly. |
| `dispose()` | The view is closing. Free every geometry, material and texture, and remove `root` from its parent. |

## Map space

- 1 unit = the sheet's width (21 cm on A4).
- The origin is the centre of the sheet, on the paper. +X points towards the sheet's right edge, +Y up out of the paper, +Z towards the sheet's bottom edge (the reader's side).
- The sheet spans x from -0.5 to 0.5 and z from -0.707 to 0.707.
- +Z, the reader's side, is the map's front. With `followStrength` at 1 the app keeps +Z turned towards the phone.
- Everything must stay inside x and z from -0.6 to 0.6 and y from 0 to 0.8, at every moment of every animation. Bubbles stay at y = 0.15 or higher. The centre floats about 0.4 above the paper.
- The app places, and in AR turns, `root`. Never move, turn or scale `root` itself: animate its children.
- World units are not map units. In AR the whole map is scaled into MindAR's world, and the camera sits at the world origin. To measure distances or directions, work in map space, for example `root.worldToLocal(camera.getWorldPosition(v))` for the camera's position in sheet widths. `Object3D.lookAt` and sprites work as they are.

## Lights and rendering

- The app adds two lights to map space in both views: a `HemisphereLight(0xffffff, 0x8d8d96, 2.2)` and a `DirectionalLight(0xffffff, 1.8)` at (0.5, 1.6, 1.1), pointing at the sheet's centre. Use them, or use unlit materials. Do not add lights of your own; they would light the whole scene.
- Do not change the renderer: no changes to pixel ratio, tone mapping, colour space, clear colour or shadow maps. No post-processing.
- Set `texture.colorSpace = THREE.SRGBColorSpace` on colour textures (canvas textures included).
- Transparent parts need `transparent: true`; most also want `depthWrite: false`.
- Labels and glass textures: draw them once at load on canvases, at double resolution, with the system font stack (`system-ui, -apple-system, "Segoe UI", sans-serif`). The placeholder map shows how.
- A label that should sit under its bubble on screen from every angle: keep the sprite at the bubble's centre and move `sprite.center.y` above 1 (see `hangBelow` in the placeholder). Moving it down in 3D makes it slide behind the bubble when seen from above.

## Code rules

- Import only `three`, addons that ship with three 0.161.0 (`three/addons/...`), and `../stage/map-contract` (types and `CENTRE_ID`). Nothing else from the app, and no other npm packages. three.js must stay at 0.161.0: the tracking library breaks with newer versions.
- TypeScript, as in the repo: strict mode, no enums, no constructor parameter properties (the build uses `erasableSyntaxOnly`).
- Take every text, category and image from `context.content`. Do not hard-code labels: the real content comes later. Design for 1 to 12 nodes, and for a missing `photo` or `thumb` (show a neutral placeholder).
- Respect `context.reducedMotion`: no idle motion, and short fades instead of zooms and grow-ins.
- Work in both modes. In `'ar'` the camera feed is behind the map: white paper with black graphics, or a desk. In `'preview'` the background is a dark gradient with the sheet lying on it.
- Tap targets: invisible spheres larger than the bubbles, at least 44 px on screen at a normal holding distance. The raycaster ignores `visible`, so invisible meshes still get hit.

## Assets

- Put files in `src/map/assets/` and import them with `?url`, for example `import glassUrl from './assets/glass.webp?url'`. Vite then bundles them and they work under the site's `/ar-cv/` path. Never build asset paths from strings.
- Images: WebP (or PNG/JPG), at most 1024 px on the longest side.
- 3D models: GLB through `GLTFLoader` from `three/addons/loaders/GLTFLoader.js`, without Draco, Meshopt or KTX2 compression (each needs an extra decoder).
- Budget: all map assets together under 1.5 MB, a thumbnail under 60 KB, the photo under 120 KB.

## Performance

- Under 50 draw calls per frame for the whole scene. `?debug` shows the total in the top-left panel. It includes the debug helpers (5 draw calls) and, in the no-camera view, the paper and its shadow (2 more).
- 60 fps on an iPhone 16 while tracking runs: tracking already uses much of the phone's GPU, so keep geometry light and shaders simple.
- No shadows, no post-processing, no real-time blur. Fake glass with textures drawn once.
- `update()` must not allocate. Avoid `new` and array copies per frame.

## Trying it out

Clone the repo and run the app on a computer (Node 24, see `.nvmrc`):

```bash
git clone https://github.com/kjamesjitkul-maker/ar-cv.git
```

```bash
cd ar-cv && npm ci --ignore-scripts
```

```bash
npm run dev
```

Then open:

- http://localhost:5173/?preview&debug: the no-camera view, with the sheet outline, the axes (red +X, green +Y, blue +Z), the allowed space as a pink box and a 0.1 reference cube. Drag to turn, tap to pick.
- http://localhost:5173/?fakecam&debug, then tap **Start AR**: a simulated phone camera films the printed sheet on a 16-second loop: off the sheet, found (grow-in), circling, lost (fade-out), found again (fade-in).

`npm run build` must pass (it type-checks first). James then tests the merged result on his iPhone.

## Handing it back

- Best: on a branch named `map-design`, with changes only inside `src/map/`, pushed to the repo or sent to James as a zip of the `src/map/` folder.
- Include `src/map/NOTES.md`: what each file does, the main constants to tune, your design decisions, and the draw calls and frame rate you measured.
- If the interface needs to change, do not change it yourself: describe the change in NOTES.md, and James will decide.

## Checklist

- [ ] `src/map/index.ts` exports `createMap`, and `npm run build` passes with no errors.
- [ ] Imports only `three`, `three/addons/...` and `../stage/map-contract`.
- [ ] Nothing ever leaves the allowed space (check with `?preview&debug`, through every animation).
- [ ] `show(true)`, `show(false)` and `hide()` look right, and a quick lost-and-found does not flash.
- [ ] `pick()` returns the right ids, `CENTRE_ID` for the photo, and `null` for empty space and while hidden.
- [ ] `focus(id)` and `focus(null)` look right, also when browsing from card to card; `hover(id)` (if you add it) lights a bubble up in the no-camera view.
- [ ] Reduce motion: no idle motion, fades only.
- [ ] Works with 1 node and with 12, and without a photo or thumbnails.
- [ ] `dispose()` frees everything: open and close the no-camera view ten times; no warnings or growing memory.
- [ ] Under 50 draw calls in total and smooth in both views; no console errors (one three.js warning about `outputEncoding` in AR is expected).
- [ ] No real names or private content anywhere: placeholders only.
- [ ] `src/map/NOTES.md` written.
