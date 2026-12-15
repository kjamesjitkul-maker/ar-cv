# AR CV: 3D map design brief

You are designing the 3D map for AR CV, which the project also calls the cloud or mind map.

## What and why

A recruiter holds the printed sheet, scans its big QR code, taps **Start AR** and points the phone at the paper. Your map, James's photo surrounded by bubbles, then grows up out of the paper above the QR code.

The point is to show that James builds with new technology instead of only listing it, so it must feel silky smooth.

**Decided** items are fixed: ask James before changing one. **Targets** are goals to test against, not promises.

**Who does what.** The app (already built, with a placeholder map) handles the camera, the tracking, detecting when the sheet is found and lost, smoothing the movement, telling taps from drags, the HTML cards, the no-camera preview, and the `followStrength` turn of the whole map. Your map only draws and animates what sits above the paper, and answers which node a tap hit.

## How it is seen

- The A4 sheet lies flat on a desk, likely printed in black and white, in daylight to dim light.
- The phone is 20 to 60 cm away, in portrait, at steep and flat angles. Readers walk around it, so the map must look good from every side.
- The live camera feed is behind the map: white paper with black graphics, or a desk. Draw no background.
- The no-camera preview shows the same map on a virtual sheet, turned by dragging.
- **The sheet:** the CV page blurred to an outline; a big QR code (about 10 cm) on a white card in the middle, with a label under it; bold black dots and rings joined by thin lines around it, giving the camera detail to track.

## Coordinates and fit

- 1 unit = the sheet's width (21 cm on A4). The origin is the centre of the sheet, on the paper.
- +X points towards the sheet's right edge, +Y up out of the paper, +Z towards its bottom edge.
- The sheet spans x from -0.5 to 0.5 and z from -0.707 to 0.707.
- **Fit.** Everything, bubble edges included, stays within x and z from -0.6 to 0.6 and y from 0 to 0.8. The map spins, so keep it within a radius of 0.6.
- **Heights (Decided).** The centre floats about 0.4 above the paper, over the QR code. Bubbles stay at y = 0.15 or higher, bob included.
- **Anchor and units (Decided).** One root object, attached by the app to the tracked sheet. Sizes in map units; the map's tunable numbers in one config file of its own.

## The look

Liquid glass: see-through panels that blur what is behind them, with a bright edge and a soft shadow.

- **Faked in 3D.** Only the HTML panels get real blur. Bubbles and the photo ring use a glass texture drawn once on a canvas at load. No refraction ("bending light") effect.
- Match the glass of the app's HTML card, since the card grows out of a bubble. For now that is a dark tinted see-through fill with white text, a thin bright edge and a soft shadow (the repo's `src/styles/app.css`); it will be tuned on the iPhone.
- **Categories (Decided).** A faint tint each for Work, Research, Founder, Education and Extra, subtle enough that the glass stays the main look.
- **Contrast.** Labels must read over white paper with busy black print and over a dark desk. The HTML panels are planned to switch between light and dark glass by camera brightness. Find one bubble style that works on both, or draw both texture sets at load and switch.
- **Type.** The system font (`system-ui, -apple-system`), drawn onto canvases.

## The parts

**Centre photo (Decided).** A round photo of James, about 0.22 across, with a thin glass ring and the label "James" under it. It always faces the camera (a billboard).

**Nodes, drawn as bubbles.**

- **Shape (Decided).** Up to 12. Each is a small glass pill with a thumbnail and a label of two or three words, in its category tint.
- **Facing (Decided).** They face the camera so labels stay readable, even seen from almost straight above.
- **Layout (Decided).** An invisible flattened sphere, wider than tall, around the photo. Positions are fixed and calculated once, with no physics, so it looks the same every time.
- **Depth (Decided).** Bubbles further from the camera get slightly smaller and dimmer, for depth and so bubbles behind the photo don't clutter it.
- **Placeholders.** Work 1 to 3, Research 1 to 3, Founder 1 and 2, Education 1 and 2, Extra 1 and 2, plus long labels. Real content and its order come later from a content file.

**Lines (Decided).** Thin, semi-transparent white lines from the photo to each bubble. They fade on white paper: test there; ask James before changing them.

**Rising out of the paper.** It should feel grown out of the sheet, not stuck on the screen. Ideas: the photo rises from the paper in the grow-in; a faint glow on the QR card (flat things show tracking wobble most); dots and lines echoing the print.

## Motion

Durations 200 to 450 ms with a soft spring easing, unless stated.

- **First appearance (Decided).** The first time the sheet is found, the app asks for the full grow-in: the photo scales in first, then the bubbles one by one about 40 ms apart, then the lines draw in. **Target:** about 0.6 s. The 12-bubble stagger alone takes 0.44 s, so overlap the steps but keep the order.
- **Lost and found.** On loss, the app holds the map still for 0.5 s, then asks it to fade out; once invisible, stop drawing it. When the sheet is found again, the app asks the map to fade back in.
- **Idle (Decided).** A slow spin around the vertical axis (about one turn per 90 s), and a gentle bob on each bubble.
- **Reduced motion.** With the system setting "reduce motion" on, spin and bob stop (Decided), and zooms, the grow-in included, become short fades. Billboarding and depth stay.
- **`followStrength` setting (0 to 1).** At 0 (the default) the map stays fixed on the paper and the reader can walk around it. At 1 the whole map turns to face the phone, so the reader always sees the front. Values between give a partial turn. James picks the value after testing, so design for any value. +Z, the reader's side (towards the sheet's bottom edge), is the front.

## Tapping

Readers get no instructions, so bubbles must look tappable.

- **Tap or drag (Decided, the app's job).** A tap moves under 10 px and lifts within 300 ms; the app then asks your map which node it hit.
- **Hit areas (Decided).** Invisible spheres bigger than the bubbles (and one for the photo), at least 44 px on screen at a normal holding distance. If they overlap, the nearest wins. Never draw them; no hits while faded out.
- **The zoom (Decided, about 400 ms, springy).**
  1. The tapped bubble grows and moves toward the camera.
  2. Other bubbles shrink to about 85% and fade to about 40%. The map moves back slightly, a "zoom out a little" feeling. The photo and lines dim too.
  3. The app's card grows out of the bubble's spot on screen, animating only `transform` and `opacity`.
- **The photo** opens an "About me" card. Treat it like a bubble tap.
- **The card (Decided).** HTML, not 3D. A thumbnail or short muted looping clip, then role, organisation and dates, two to four short lines, skill tags and link buttons. At most 70% of the screen height, scrolling inside. Links open in a new tab.
- **Browsing (Decided).** Swipes or arrows move through the cards in CV order, and the matching bubble lights up.
- **Hover.** In the desktop preview, bubbles light up slightly on mouse hover. The app tells the map which bubble is under the pointer.
- **Closing (Decided).** Tap outside, tap X, swipe down or press back. The card shrinks back into its bubble and the map returns to normal.
- **Tracking lost while a card is open (Decided).** The card stays open. The map fades out behind it and returns when the sheet is found. Keep fade and focus independent.

## Performance

Target phone: James's iPhone 16, with tracking running. Tracking is the heaviest part of the page and shares the GPU, so add as little as possible.

- **Target:** 60 fps, no visible stutter.
- **Target:** under 50 draw calls per frame for the whole page; aim well below.
- **Target:** own code (all but three.js and the tracking library) under 150 KB gzipped, yours included.
- **Target:** WebP photo under 120 KB, thumbnails under 60 KB each, all images under 1.5 MB.
- Pixel ratio capped at 2. No shadows, no post-processing (bloom, depth of field), no real-time blur.
- Draw labels and glass textures once onto canvases at load, at double resolution, and reuse them.
- No animation library; a tiny tween helper is enough.
- Rendering stops when the tab is hidden and sometimes slows, so drive motion from elapsed time and clamp long gaps.

## Tech limits

- three.js 0.161.0 only, pinned because the tracking library (MindAR 1.2.5) needs it. No other npm packages.
- System fonts only: no web fonts or font files.
- No asset formats that need extra decoders, such as compressed textures or meshes. Prefer shapes built in code; plain GLB models are allowed (see the export guide).

## What to deliver

1. A working three.js build of the map, with placeholder content.
2. A short note of your design decisions, including any three.js add-ons used and anything that questions a Decided item.

The exact delivery format (the code interface and the files) is set out in a separate export guide, `docs/map-export.md` in the repo. Read it before you start, and follow it before anything is handed back. The repo is public, so use placeholder content only.

## Checklist

- [ ] Inside the box: bubbles at y = 0.15 or higher, centre about 0.4 up.
- [ ] Good from every side, 20 to 60 cm away, steep and flat, over white paper and a dark desk.
- [ ] Every Decided item in place; reduce motion turns zooms into fades.
- [ ] Hit areas at least 44 px; right across fades and at `followStrength` 0 and 1.
- [ ] Performance targets and tech limits met.
- [ ] Follows `docs/map-export.md`, with the design note.
