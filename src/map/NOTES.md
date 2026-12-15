# 3D map: design notes

The map for the AR CV, built from `docs/map-design-brief.md` and delivered as `docs/map-export.md` asks.
Placeholder content only. three.js 0.161.0 with no add-ons and no asset files: everything is drawn in code.

## Files

| File | What it does |
| --- | --- |
| `index.ts` | `createMap()` and the `GlassMap` class. Builds the sprites and meshes; each frame runs the fades, the grow-in, idle motion, focus, hover and the depth cue, and keeps everything inside the allowed space; answers `pick()`; compiles the shaders early; frees everything in `dispose()`. |
| `config.ts` | Every number worth tuning, grouped by topic. Start here. |
| `glass.ts` | Draws the glass onto canvases once, at load: the bubble pills (tinted glass, an icon or the thumbnail, the label fitted to two lines), the photo with its ring and name label, and the soft blob and ring used on the paper. Loads the photo and thumbnails. |
| `layout.ts` | The fixed bubble positions (the crown, below). |
| `threads.ts` | The lines and the stem: thin ribbons turned towards the camera, all in one mesh. |
| `ground.ts` | The shadows and the glow on the paper: soft quads, all in one mesh. |
| `motion.ts` | Easing curves and a damped spring. |

## Main constants (`config.ts`)

- `GLASS`: the glass look (fill, tint, sheen, edge, shadow). Tune it together with the HTML card's glass in `src/styles/app.css`.
- `BUBBLE`, `CENTRE`: pill height and label font; photo size, ring and name label.
- `LAYOUT`: the crown's radius and its two heights.
- `GROW`: grow-in timing. `FOCUS`, `HOVER`, `DEPTH`: the tapped bubble, the others, the depth cue.
- `MOTION`: spin, bob, spring and fade times. `LINES`: width in screen pixels and opacity.
- `GROUND`: shadows, glow and the grow-in ripple. `HIT`: tap targets. `TINT`: one colour per category.

## Design decisions

**Layout: a crown.** The bubbles go round the photo in CV order, alternating between a lower ring
(y 0.22) and an upper ring (y 0.60), 0.44 out from the axis, node 1 at the front and the next ones
towards the reader's right. Neighbours never sit side by side at the same height, so their labels
rarely cover each other. Scored against a Fibonacci spiral over many viewing angles (20 to 60 cm,
steep to flat), the share of views where a near bubble is more than 30 % hidden fell from 7.3 % to
1.3 % (pills 0.24 wide) and from 10.0 % to 2.6 % (wide pills, 0.30). With an odd count the last
bubble sits between the rings. Wide pills sit a little further in, so their edges stay inside radius
0.6 even at the grow-in's overshoot or when hovered.

**Glass: one style for both backgrounds.** A dark, tinted, see-through fill with white text, a bright
top edge, a sheen across the top-left and a soft shadow, as on the HTML card. The fill is dark enough
for white text over white paper, and the bright edge outlines each pill over a dark desk, so there is
one set of textures and nothing to switch. It is faked: drawn once per bubble at load, with no
real-time blur or refraction. The category tint goes into the fill, a glow along the bottom edge, the
thumbnail ring and the icon. Until there are thumbnails, each category has a simple icon drawn with
canvas paths (briefcase, flask, rocket, cap, sparkles).

**Photo.** One sprite holds the photo, its glass ring and the name label under it, so the label never
drifts from the photo. Without a photo it shows a neutral silhouette.

**Lines.** WebGL draws lines one device pixel wide, too thin over a camera picture, so each line is a
thin ribbon turned towards the camera: 1.5 px wide at the photo, 1 px at the bubble, white at 55 %,
soft at both ends. Lines run from glass edge to glass edge as seen from the camera, and draw behind
the glass. A stem joins the photo to the paper, so the map reads as growing out of the sheet.

**On the paper.** A soft shadow under the photo and under each bubble (wider and fainter the higher
it is), a faint blue glow on the QR card under the photo, and a ring that runs out across the paper
during the grow-in. All soft-edged: hard edges on the paper would show any tracking wobble.

**Grow-in.** The photo rises out of the paper (0.3 s), the bubbles fly out of it one by one, 36 ms
apart with 12 nodes (40 ms with fewer), and each line draws out once its bubble is on its way:
0.66 s in all.

**Idle motion.** The map turns once in 90 s, in the direction that brings the bubbles past the front
in CV order, and each bubble bobs gently (0.006, about 1 mm). The spin eases to a stop while a card
is open and picks up again after.

**Focus.** The tapped bubble grows to 1.45 and moves 0.13 towards the camera (at most halfway there),
on a soft spring (about 400 ms, a slight overshoot). The others go to 85 % size and 40 % opacity,
the photo and lines dim, and the whole map shrinks to 94 %. The photo grows less (1.22). Browsing
just moves the focus: the old bubble springs back as the new one comes forward.

**Depth.** Bubbles further from the camera than the photo shrink to 86 % and dim to 52 % at most,
and their lines dim with them.

**Allowed space.** Every frame, each glass shape is kept within radius 0.6 and between the paper and
0.8 (bubble edges at 0.15 or higher), allowing for its scale and for how the camera turns it, by
moving it in or up. Shadows are kept inside too.

**Tapping.** Each item has an invisible sphere that encloses its glass with 6 % to spare and is never
under 24 px in radius on screen (48 px across, at any distance). The nearest sphere wins, with one
refinement: a tap right on a bubble's glass picks that bubble, even inside a nearer bubble's sphere
(question 2). No hits while fading out or hidden, or before an item has grown in.

**Reduced motion.** No spin and no bob. The grow-in, losing and finding become 0.2 s fades. Focus only
dims the others: no zoom, no movement, no shrinking.

**Performance.** All sprites share three's one sprite geometry; the lines and the shadows are one mesh
each. Textures are uploaded and shaders compiled while the map is still hidden (in AR, while the
reader looks for the sheet), so the first frame of the grow-in does not stall. `update()` allocates
nothing. The no-camera view waits up to 400 ms for the photo and thumbnails; AR does not wait.

## Measured

- **Draw calls:** the map uses 15 at rest with 12 nodes (13 sprites, the lines, the shadows) and 16
  during the grow-in (the ripple). Whole page with the debug helpers: 23 in `?preview&debug`, 21 in
  `?fakecam&debug`.
- **Frame rate:** 60 fps in `?preview&debug` in a desktop browser. Not yet measured on the iPhone 16.
  `update()` takes about 0.006 ms per frame on a desktop.
- **Size:** the map's chunk is 26.7 kB (9.6 kB gzipped). No asset files.
- **Automated checks**, run in the browser with a test page that drove the map frame by frame. Each run
  took up to 300 random camera poses (20 to 62 cm away, from nearly straight above to flat, tilted
  up to 35°) and from each went through the grow-in, hover, focus, browsing, the photo's card, losing the sheet
  with a card open and finding it again. There were runs with 1, 2, 3, 5, 7, 9, 11 and 12 nodes, with
  long labels, and with reduced motion. Nothing left the allowed space (worst: radius 0.589, top
  0.773, lowest bubble edge 0.16). Every tap at a bubble's centre, and 21 px out from it in eight
  directions, found the right item (3,215 and 25,720 taps in the 12-node run). No tap hit while the
  map was fading out. A quick lost-and-found never jumps more than 0.09 in opacity per frame.
- **In the app:** in both views, tapping bubbles and the photo, browsing from card to card, closing,
  hover and dragging. In AR, losing and finding the sheet with a card open. A photo and thumbnails
  (with one broken link) drawn into the glass. Opening and closing the no-camera view 22 times: no
  warnings and no growing memory; every geometry and texture is freed.

## Questions for James

1. **Lines over white paper (Decided).** As the brief expects, the thin white lines nearly vanish over
   the white sheet; they read well over the desk. One option that keeps them white: a faint dark edge
   on each side of the ribbon. Not done: say if you want it.
2. **Taps (Decided: the nearest wins).** I kept "the nearest sphere wins" but added that a tap right on
   a bubble's glass picks that bubble, even inside a nearer sphere. Otherwise a near bubble's large
   sphere can take a tap aimed at a bubble you can clearly see behind it. `HIT.preferGlass = false`
   turns this off.
3. **Grow-in (target about 0.6 s).** It takes 0.66 s with 12 nodes, to keep the bubbles close to 40 ms
   apart (36 ms). For 0.6 s exactly, set `GROW.staggerTotal` to 0.34 (31 ms apart).
4. **Label size.** On an iPhone, labels are about 11 points high at 40 cm (more on the front bubbles)
   and about 7 at 60 cm. Bigger labels need bigger pills, and 12 of them only just fit in radius 0.6.
   Worth checking on the phone.
5. **The no-camera view turns with the map (app).** That view's camera orbits once in 100 s in the
   same direction as the map's spin (90 s), so the two nearly cancel: the bubbles hardly move against
   the view while the sheet turns under them. The placeholder spun the other way. I kept this
   direction because in AR it puts the CV in reading order, left to right, with the next bubble
   coming in from the right. Suggested fix in `src/fallback/viewer.ts`: switch `autoRotate` off
   (the map already turns), or set `autoRotateSpeed` to -0.6.

## Interface

No change needed. If the bubbles should later switch between dark and light glass with the brightness
of the camera picture, an optional `setTheme('dark' | 'light')` on `MapModule` would let the app tell
the map; the glass would then be drawn in both styles at load.
