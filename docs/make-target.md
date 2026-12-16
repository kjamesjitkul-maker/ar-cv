# Rebuilding the CV's pictures and its tracking target

Since 16 Dec 2026 the app tracks James's CV itself: the page a recruiter has open on a laptop or printed out. There is no special AR sheet any more. The 3D copy that comes out of the page (`src/map/cv/`) and the tracking target are made from the same PDF, so any change to the CV (new text, a new layout, the QR code) means making both again. Once the new target is deployed, the old CV stops working with the app.

Needs a Mac (the script uses Apple's own frameworks) and Node 24.

## 1. Make the pictures

Put the CV as a one-page PDF at `private/cv.pdf`. The `private/` folder is git-ignored, so the PDF itself never goes into the public repo.

```bash
npm run cv
```

This runs `tools/cv/make-cv.swift` and takes about 10 seconds. It first blanks the phone number and the email address: it finds them in the PDF's own text and covers them with white. Then it checks, with Apple's text recognition, that neither can be read in the pictures, and stops without writing anything if one can. James agreed on 16 Dec 2026 that the rest of the CV may be public. It writes:

| File | What it is | In git? |
| --- | --- | --- |
| `src/assets/cv/page.png` | The page for the 3D copy, 2048 px wide, a 64-colour palette PNG | Yes, public |
| `src/assets/cv/layout.json` | Each part's box on the page (photo, name, headings, sections) | Yes, public |
| `src/assets/sheet/sheet.png` | The tracking image, 1000 px wide | Yes, public |
| `src/assets/sheet/paper.png` | The same page, used as the paper in the no-camera view | Yes, public |
| `private/cv-layout.png` | The page with every part's box drawn on it, to check | No |

The parts start as rough boxes in millimetres in `tools/cv/regions.json`; the script shrinks each to the ink inside it. When the CV's layout changes, move the rough boxes so each still holds its part, run the script again and look at `private/cv-layout.png`: every box should hold one whole part and nothing of its neighbours.

Before you commit, open `src/assets/cv/page.png` and make sure no phone number or email address can be read.

## 2. Compile and test the tracking target

```bash
npm run dev
```

Open http://localhost:5173/tools/target-lab.html?auto in the browser. The lab:

1. compiles `sheet.png` into a MindAR target (about 25 seconds);
2. films the page with a simulated phone camera from 16 views (near, far, tilted, turned, dim, out of focus, close on a corner) and 5 moving sequences, and runs MindAR's own detector and tracker on each;
3. shows a table with the tracked points and how far MindAR's idea of the page corners is from the real corners.

A plain CV is harder to track than a pattern made for it: on 16 Dec 2026 it was found in every view, but close-ups and steep tilts failed for lack of tracked points, while whole-page views from 40 to 65 cm passed. That is enough for the 3D CV, which never needs the phone close (a tapped section comes to the camera). A big QR code on the CV adds features and should help.

Click **Save** to write the compiled target to `src/assets/sheet/sheet.mind`; `?auto&save` saves on its own when the tests end. To test another image without saving it, add `&img=/private/other.png` to the address.

## 3. Check it in the app

Open http://localhost:5173/?fakecam=screen&debug and tap **Start AR**. The simulated camera films the CV on a laptop screen on a 16-second loop (`?fakecam` alone films it lying on a desk). The blue page fill should sit exactly on the page whenever the camera holds still, and the copy should come straight out of it.

## 4. Commit and deploy

1. Commit `src/assets/cv/`, `src/assets/sheet/sheet.png`, `paper.png` and `sheet.mind`, and push to `main`. The deploy takes a few minutes.
2. Open the new CV on a laptop (or print it at 100 %) and test it with the phone against the live site.
