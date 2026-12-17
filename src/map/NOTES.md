# 3D map: design notes

The map for the AR CV. Since 16 Dec 2026 the default is the 3D CV (`cv/`, next section): an exact copy
of James's CV that comes out of the page towards the reader. The earlier mind maps, built from
`docs/map-design-brief.md`, stay reachable with `?map=` for comparison; their placeholder content is in
the repo and James's own text shows only on the dev server (see Content, under the brain's three parts).
three.js 0.161.0 with no add-ons.

## The 3D CV (`cv/`, the default)

James, 16 Dec 2026: no special printout any more. A normal CV (a PDF on a laptop, or paper) carries a big
QR code; scanning it opens the site, which asks the reader to point the phone at the CV, and "imagine
like a movie, 3D movie": an exact copy of the page comes out of it, bigger, so the reader steps back to
take it in, then moves closer to read. He chose it over the brain ("scratch the 3D brain design") and
asked for more designs in this direction, hence three looks:

| Look | `?map=` | What it does |
| --- | --- | --- |
| Pop-out | `cv` (default) | The copy keeps the page's layout and comes apart in depth towards the reader: blocks 0.045 page widths out, headings 0.085, the title 0.1, the name 0.13, the photo 0.17; the header sits 0.05 further out and the right-hand column 0.025 further than the left. Soft shadows on the page behind. |
| Wall | `cv-wall` | The sections spread apart (1.45 times across, 1.16 times up) into a wall that curves round the reader, each turned to face them and on its own paper panel; the copy's page fades out once they have lifted off, so no half-seen text shows between them and no panel is cut by it. |
| Hologram | `cv-holo` | The pop-out as glowing cyan type on dark glass, with drifting scan lines. Dark glass rather than added light, so it also reads over a bright laptop screen. |

How it plays (`cv/cv-map.ts`, timings at the top):

1. Found: a light sweeps down the page (0.6 s) while the copy lies exactly on the real page.
2. The copy lifts off (1.45 s, a slight overshoot), turns to face the reader and grows. At rest it is 1.1
   times the page's width (0.55 map units at the app's default map scale of 2) and its centre sits 32 %
   of the way from the page to the phone, so from where the reader stood it looks about 1.6 times as big
   as the page and most readers step back.
3. Its layers come apart, top to bottom (1.2 s each, 0.06 s apart). The emptied places on the page keep a
   faint imprint.
4. Then it stays completely still: no sway, bob or breathing, and the tracking no longer moves it (see
   "Holding still" below). Reduced motion: no sweep or flight, only fades; a section brought close
   cross-fades.

Rest pose: worked out once from where the phone is when the page is found (and again when it is found
after being lost), then fixed to the page, so the reader can move round it and see it in depth. It faces
the phone; its up is the phone's up, or the page's top when the two are within 35°, so it reads upright
whether the CV lies on a desk or stands on a laptop screen. It never faces the page more flatly than a
facing direction 0.3 high, and its lowest corner stays 0.03 sheet widths above the page. Pinching resizes
the copy about its own centre, which stays where it is in the room: the app's map scale multiplies its
width (0.5 to 6).

Tap a section: it flies to the camera (about 0.5 s) and stays there as a reading card on paper, centred,
up to 90 % of the view's width and 62 % of its height, with "Tap anywhere to put it back" under it; the
rest dims to 20 %. It stays when the page leaves the camera (`holding` in the contract lets taps through),
so the reader can lower the phone to read. Sections: the header (photo, name, title), Contact, Education,
Skills, Tools, AI tools, Languages, each experience item and the QR code; the lone Experience heading
cannot be brought close. The app's HTML cards are not used: the copy is the content.

Drag (AR only): turns the copy up to 66° each way, and 34° up or down, to show its layers from the side;
it springs back when let go. The no-camera view turns its camera instead.

The page picture and the parts' boxes come from `npm run cv` (`tools/cv/make-cv.swift`, run on
`private/cv.pdf`): it blanks the phone number and email address (found by searching the PDF's text, then
covered with white), checks with text recognition that neither can be read before it writes anything, and
writes `src/assets/cv/page.png` (2048 px wide, a 64-colour palette PNG of about 400 kB),
`src/assets/cv/layout.json` (each part's box, from the rough boxes in `tools/cv/regions.json` snapped to
the ink), the tracking picture `src/assets/sheet/sheet.png`, the no-camera view's paper
`src/assets/sheet/paper.png`, and a check overlay in `private/cv-layout.png`. James agreed (16 Dec 2026)
that everything on the CV except the phone number and email address may be public.

Measured with the target lab (the plain CV, 640 × 480): found in all 16 single views, but only 6 pass every
check. The plain CV has few tracking points (32 on the 256 px copy, 13 on the 128 px copy), so close-ups
(22 cm, half the page, a corner) and steep tilts (60°) lose it, while whole-page views at 40 to 65 cm and
30° tilts work. Hence sections come close by tapping, so nobody has to move the phone close, and the camera
now asks for 1280 × 720 (`?res=`).

The QR code (17 Dec 2026). So a reader does not have to scan a code somewhere else first, the CV itself
carries the QR code that opens the site, in place of "REFERENCE / Available upon request" at the bottom
right (James's choice), with "Scan with your phone camera" beside it. `npm run qr`
(`tools/cv/add-qr.swift`) makes `private/cv.pdf` from Word's export, `private/cv-original.pdf`: it covers
the REFERENCE block with white, draws the code as sharp vector squares and the label in Rockwell (the CV's
own Sanchez is not installed on the Mac), keeps the page's text and its two links, and checks that the
code reads back as the address and touches none of the CV's text. The code is 16 mm, not the planned 2 cm:
the last line of text above ends 2.3 mm over it, and its bottom stays 5 mm from the paper's edge, inside
what printers print (33 modules of 0.48 mm; not yet scanned with a phone). At the tracking image's scale
the code is a small grey patch, so it adds little to track: with it the target lab gives about the same as
before (34 and 12 tracking points, 5 of 16 views pass). The lab's moving sequences change from target to
target (with the code, its hand shake loses the page after 6 of 60 frames but moving closer is followed
throughout; with the code's area left blank, the other way round), as the page has few strong features. In
the app, the simulated camera's shaking hand at twice an ordinary tremor kept the page tracked in every
frame.

Holding still (James, 17 Dec 2026, after his first try on the iPhone: "very shaky ... just let it be
there"; then, before the hold below was even live: "Can't you just make it so that it comes out and stay
still?"). This is the app's part, `src/ar/steady.ts`, set in `config.steady`. By default the shown page
pose settles in for 0.5 s after the CV is found (gliding to short averages of the tracked pose, while the
copy still lies on the page), then stays exactly where it is until the CV is next found after being lost:
the copy comes out and stays put on the screen whatever the tracker reports, and the camera picture moves
under it. The copy's rest pose keeps following the reader a little longer (0.6 s, or 1.3 s the first
time), so it is worked out against the pose that stays. In the app with the simulated camera, after the
copy was out it moved 0 px at twice an ordinary tremor and at four times, with an 8° phone turn and a step
back on top; while it comes out, its motion was as smooth with a shaking hand as with a still one; the
page stayed tracked throughout. The old smoothing (`?hold=off`) moved the copy 31 px a frame on average at
twice an ordinary tremor, up to 158 px. Why it shook, recorded from the simulated camera held still in a
trembling hand: MindAR's pose of the page is steady across the view (within 1 % of its distance) and in
how the page is turned in its own plane (within 2°), rougher in depth (up to 11 %), and very noisy in
which way the page faces: up to 28° off, often in bursts of one to two seconds, because the tracker cannot
tell a page seen nearly straight on tilted one way from one tilted the other way. The copy floats a third
of the way to the phone, so that tilt noise swung it most (65 px a frame). `?hold=follow` keeps the first
hold built for this, which holds still through trembling but glides after real moves: each part has its
own average and threshold (position and roll from the last 0.6 s, following once the page has moved 5 % of
its distance across the view, 12 % in depth or turned 4°; the tilt from the last 3 s without its 40 %
outliers, following only past 20°), and the tilt is kept relative to the line of sight, so a turning phone
needs no tilt change. In the app it held completely still at twice an ordinary tremor and followed an 8°
turn of the phone by the right 87 px in about a second; `?steady=2` holds through twice as much.

Not checked yet: on an iPhone; the copy's size and distance in a real room; reading speed of the close-up.

## Files

| File | What it does |
| --- | --- |
| `index.ts` | `createMap()`: reads `?map=` from the address and loads that look, the 3D CV by default. |
| `cv/cv-map.ts` | The 3D CV: the copy's rest pose, the found choreography, idle motion, sections brought close, drag, `pick()` and `tap()`. |
| `cv/looks.ts` | The three looks' numbers: size, how far out, where each section rests, depth per kind of piece. |
| `cv/shaders.ts` | Paper cards, floating type (colour to alpha against white), the round photo, soft shadows (the type's own shape, blurred by reading a smaller mip level), the page with emptied slots, and the hologram variant. |
| `cv/assets.ts` | Loads the page picture and the parts' boxes (`src/assets/cv/`). |
| `concepts/crown.ts` | The crown, the Decided design: the `GlassMap` class. Builds the sprites and meshes; each frame runs the fades, the grow-in, idle motion, focus, hover and the depth cue, and keeps everything inside the allowed space; answers `pick()`; compiles the shaders early; frees everything in `dispose()`. |
| `core.ts` | `ConceptMap`: the same jobs for the six other concepts, which only add their look. For a concept that shows the CV's parts (the brain) it also makes a sprite per part, passes taps on to the concept (`tap()`) and swaps the photo's label for "‹ Back". |
| `concepts/*.ts` | One file per concept (brain, synapse, hologram, tree, galaxy, orbits), its numbers at the top; `shared.ts` holds their helpers. |
| `fx.ts` | For the concepts: ribbons (lines turned to the camera, or flat on the paper), sparks (soft points), the shader parts for clouds of dots, and a soft glow sprite. |
| `tags.ts` | Item art for the concepts: a marker (neuron, cell body, star, planet, bud) with a small glass label under it, a hologram card, or a part's glowing orb over a bold glass label. |
| `config.ts` | Every number worth tuning for the crown and the shared parts, grouped by topic. Start here. |
| `glass.ts` | Draws the glass onto canvases once, at load: the bubble pills (tinted glass, an icon or the thumbnail, the label fitted to two lines), the photo with its ring and name label, and the soft blob and ring used on the paper. Loads the photo and thumbnails. |
| `layout.ts` | The crown's fixed bubble positions (below). |
| `threads.ts` | The crown's lines and stem: thin ribbons turned towards the camera, all in one mesh. |
| `ground.ts` | The crown's shadows and the glow on the paper: soft quads, all in one mesh. |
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

## Concepts (`?map=<id>`)

James saw the crown and asked for several clearly different looks to choose from (2026-12-15). Add
`map=<id>` to the address: `?preview&map=brain` for the no-camera view, `?map=brain` in AR. Without it,
or with an unknown id, the crown shows. The six are rough working versions, about the same effort each:
the look and feel, not the polish. They share `core.ts`, so taps, the label glass, fades, focus, hover,
reduced motion and the allowed space behave as in the crown; each concept file only adds its look.

| id | The idea | Decided look items it changes |
| --- | --- | --- |
| `crown` | The Decided design: glass bubbles in a crown round the photo, thin white lines. | None. |
| `brain` | A see-through brain of about 4,200 small glowing dots, two halves with folds and a cerebellum, floating over the QR code with the photo in its middle; in the grow-in the dots rise from the paper and gather. With James's three parts it is a menu you dive into: see "The brain's three parts" below. Without parts, the items are brighter neurons on a ring round the photo, joined to it by thin lines with pulses of light. | Bubble shape (a glowing neuron with a small glass label), layout (a menu of parts, then one part's items on a ring), lines (coloured, with pulses), glass (only the labels). |
| `synapse` | No outline: each category is a cluster of glowing neuron bodies, like a region of the brain. Curved fibres run from the photo to a branching point per cluster, on to each item, and between the items of a category; pulses of light keep travelling along them. | Bubble shape (a cell body with dendrites and a small label), layout (five clusters), lines (curved, branching, coloured, with pulses), glass (only the labels). |
| `hologram` | A faint cyan beam rises from the QR code like a projector's. Inside it one thin glowing ring per category floats at its own height and carries its items as small see-through cards. Scanlines, a band of light rising and a slight flicker. The photo sits at the top. | Bubble shape (cards), layout (rings in the beam), lines (rings instead of lines), glass (cyan hologram cards), photo (at the top, 80 % size). |
| `tree` | A trunk of light grows out of the QR code and splits into five branches, one per category; the items open like buds at the twig tips. Thin roots spread over the paper towards the printed dots, and light runs up the trunk to the buds. The photo sits at the fork. | Bubble shape (a bud with a small label), layout (branch tips), lines (trunk, branches and roots), photo (at the fork, on the trunk). |
| `galaxy` | The items are stars in a slowly turning spiral disc of about 3,700 specks, leaning towards the reader. The photo is the bright core, each category one arm. Tapping a star draws its category's constellation; tapping the photo draws them all. | Bubble shape (a star with a small label), layout (spiral arms), lines (none until a tap: constellations), glass (only the labels). |
| `orbits` | The photo is a sun. Each category is a tilted orbit ring, and its items move along it like planets, the inner ones faster, each with a bright trail. A tap stops them all and brings the tapped one forward. | Bubble shape (a planet with a small label), layout (five tilted orbits), lines (orbit rings instead of lines), idle motion (orbiting instead of the spin). |

All six also change the grow-in (each has its own, 1.4 to 1.7 s instead of 0.66 s) and use colour per
category for lines and markers where the crown uses white. Unchanged in all: the interface, the
allowed space, the photo opening "About me", taps (spheres at least 44 px across, the art first),
the label text size (as in the crown's bubbles), the lost and found fades, focus, hover, reduced motion
(no grow-in; nothing turns, pulses or flickers) and the budget.

**Known limits, for after James picks one.**
- From the reader's side, items passing in front of the photo can cover its name label, as in the
  crown. The crown's layout was scored to keep this rare; the chosen concept needs the same.
- Glows and dots show less over the white paper than over the desk. They use normal blending so that
  they show there at all (additive light vanishes on white).
- The hologram's cards dim to 82 % for a moment now and then (its flicker). Off with reduced motion.
- Real thumbnails sit inside the markers; only the icons and placeholders have been seen so far.

## The brain's three parts

James chose the brain and asked for the CV in a few big parts that the reader taps to dive into
(15 Dec 2026): Background, Obsessions and What's next. `?map=brain` shows it.

**How it works.**
- **The menu.** The whole brain, seen from the side with its front towards the reader's right. Each
  part owns a lobe (Background the front, Obsessions the top, What's next the back): its dots take the
  part's colour (blue, violet, coral), and its label sits on the lobe as a glowing orb over a glass
  pill, joined to the photo by a line. The photo, "James", stays in the middle.
- **Diving in (0.9 s).** Tapping a part sends that lobe's dots out into a field of stars round the map,
  turning slowly, while the rest of the brain gathers into small balls of dots: the other parts, now
  smaller orbs in a dock at the front, over the paper. The part's items fly out of its label onto a
  tilted ring round the photo (six at most, so no view shows more than six). The photo's label changes
  to "‹ Back".
- **Items.** Tapping one opens its card, as before. The card's eyebrow names the part and its count
  runs over all 15. Browsing past a part's last item carries on into the next part: the map dives into
  it by itself.
- **Moving around.** A docked orb switches to that part; the photo goes back to the whole brain. In the
  menu, the photo opens About me as before. A tap that changes the view closes an open card. A tap
  during a change waits for it (one at most), and a tap back the way it came turns round at once.
- **Facing the reader.** The brain turns slowly to face the camera's direction round the sheet, plus a
  slow sway, so the lobes and the ring read from the front from any side.
- **Reduced motion.** No turning, sway, twinkle or pulses; a change of view fades out and in (0.4 s)
  instead of flying.
- **Without parts** (content with no `parts`), the brain stays whole and every item sits on the ring.

**Decided points this changes** (James said yes to the proposal that listed them, 15 Dec 2026):
- Five categories become three parts. The categories stay in the content, since the other concepts
  use them, but the brain colours by part.
- One ring of bubbles becomes two levels: the parts, then the items of one part.
- At most 12 bubbles becomes at most 15 items, at most 6 in one part.

**Interface** (`src/stage/map-contract.ts`). Optional additions; maps that ignore them work as before:
- `MapPart`, `MapContent.parts` and `MapNodeContent.part`.
- `MapModule.tap?(id)`: the app calls it on every tap. True means the map handled it (a part, or
  back), so the app opens no card and closes an open one.
- `focus(id)` on an item of another part dives into that part (browsing).

The app side (`src/app.ts`, outside the map): `handleTap()`, the part as the card's eyebrow, and the
local content below.

**Content.** The committed placeholder (`src/content/placeholder.ts`) has the three part names and
6, 6 and 3 numbered items. On the dev server only, a git-ignored `private/content.ts` replaces it
with James's own labels and card drafts (`src/content/local.ts`). Production builds never include it:
the build has no draft text (checked by searching `dist/`).

**Measured.**
- An automated check in the browser drove the map through every view in turn (the menu, each part, back,
  a switch from part to part), with 40 random camera poses per view, taps at every item and around it,
  then taps, focus, a lost and found, reduced motion and memory. Nothing left the allowed space in any
  view or during a change: items reach radius 0.589, top 0.79, lowest item edge 0.16; dots (the brain,
  the stars, the balls) radius 0.565 and top 0.786 at most, all above the paper; lines and flashes inside.
- 1,937 taps at item centres and 15,496 around them all found an item. 4 of the 1,937 found the photo
  instead of an item just behind it, at low angles.
- The map's own draw calls: 9 in the menu, 14 inside Background or Obsessions, 11 inside What's next.
  `update()` about 0.01 ms. No new shader programs once shown; every geometry and texture freed.
- In the app with the simulated camera, through the real tap path: a part dives in, an item opens its
  card (eyebrow "Obsessions", "8 of 15"), a docked orb switches parts, the photo goes back and then
  opens About me.

**Known limits.**
- With the simulated camera close and steep (37 cm, 54° up), the top label touches the edge of the
  picture. At 44 cm everything fits, and a phone's lens sees more than the simulated 45°. Worth
  checking on the iPhone.
- While a card is open it covers the dock on a small screen: close the card to switch parts (browsing
  also moves between parts).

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
- **Concepts** (the same kind of automated check, 200 random poses each, then focus, browsing, the
  photo's card, hover, a lost and found and reduced motion). Nothing left the allowed space (worst
  item edge: radius 0.589, top 0.79, lowest item edge 0.16; lines, dots and glows inside too). Every tap
  at an item's centre, and 21 px out in eight directions, found an item; no tap hit while fading; no
  new shader programs once shown; every geometry and texture freed. `update()` takes 0.003 to 0.06 ms.

  | id | Draw calls, whole page (no-camera view) | Taps at an item's centre that hit an item in front of it |
  | --- | --- | --- |
  | `brain` | 18 (16 in AR with the simulated camera), before the parts | 15 % before the parts; 0.2 % with them |
  | `synapse` | 17 | 15 % |
  | `hologram` | 18 | 22 % |
  | `tree` | 17 | 14 % |
  | `galaxy` | 18 | 10 % |
  | `orbits` | 17 | 23 % |

  The last column is a rough measure of how often items cover each other over all those views. With
  15 items instead of 12 (15 Dec 2026), the five concepts without parts still keep to the allowed space
  and find every tap (worst item edge: radius 0.590, top 0.79), but items cover each other about twice
  as often (28 to 45 % of the taps at an item's centre hit an item in front of it). The crown fits 15
  too, but crowds: from the front some labels overlap.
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
5. **The no-camera view turns with the map (app). Done.** That view's camera orbited once in 100 s in
   the same direction as the map's spin, so the two nearly cancelled. With James's go,
   `src/fallback/viewer.ts` now sets `autoRotateSpeed` to 0 (setting `autoRotate` to false alone would
   switch back on after a drag), so the maps turn by themselves.

Questions 1 to 4 wait until James has picked a concept.

## Size in the room

James asked for the brain much bigger, "filling the room", with pinch to zoom (16 Dec 2026). The map
itself is unchanged: its allowed space, heights and sizes stay in map units as above. The app scales
the whole map about the sheet's centre instead (`config.mapScale` in `src/config.ts`, default 2, so
the brain is about 37 cm long and the map up to 34 cm tall), and in AR a two-finger pinch resizes it
from 0.5 to 6 (the brain from 9 cm to 1.1 m long). Scaling about the sheet's centre keeps the map
standing on the paper. Everything in the map already works in map space (the camera, the depth cue,
the allowed space, line widths, dot sizes and the tap spheres), so nothing here needed to change.

The limit is the tracking, not the map: MindAR follows the sheet, so the sheet must stay in the
camera's view. At 2 the reader sees the whole brain from about 60 cm. Much bigger, they see part of it
and stand further back, where an A4 sheet gets harder to track (an A3 print helps).

## Interface

Changed for the brain's three parts (15 Dec 2026): optional `parts`, `part` and `tap()`, described
above. The app may now scale `root` (16 Dec 2026, see Size in the room); no change for the map. If the bubbles should later switch between dark and light glass with the brightness
of the camera picture, an optional `setTheme('dark' | 'light')` on `MapModule` would let the app tell
the map; the glass would then be drawn in both styles at load.
