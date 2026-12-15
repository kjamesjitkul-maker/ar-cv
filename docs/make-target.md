# Rebuilding the printed sheet and its tracking target

The printed AR sheet and the tracking target are a matched pair. Any change to the sheet (the URL in the QR code, the label, the CV underneath, the graphics) means making both again and reprinting. Old printouts stop working once the new target is deployed.

Needs a Mac (the sheet script uses Apple's own frameworks) and Node 24.

## 1. Make the sheet

Put the CV as a PDF at `private/cv.pdf`. The `private/` folder is git-ignored, so the CV never goes into the public repo.

```bash
npm run sheet
```

This runs `tools/sheet/make-sheet.swift` and takes a few seconds. It writes:

| File | What it is | In git? |
| --- | --- | --- |
| `private/ar-sheet.pdf` | The sheet to print | No |
| `private/ar-sheet-preview.png` | A preview to look at | No |
| `src/assets/sheet/sheet.png` | The tracking image: exactly what is printed, 1000 px wide | Yes, public |
| `src/assets/sheet/paper.jpg` | The same picture, used as the paper in the no-camera view | Yes, public |

It then checks that the QR code still decodes from a sharp, a small and an out-of-focus copy of the sheet, and fails if any check fails.

The settings are at the top of the script: the URL, the label text, the seed for the pattern of shapes, the blur and fade of the CV, the QR code size, the margin and the spacing between shapes. A different seed gives a different pattern.

Before you commit, open `src/assets/sheet/sheet.png` and make sure nothing on it is readable or private: it is published with the site.

## 2. Compile and test the tracking target

```bash
npm run dev
```

Open http://localhost:5173/tools/target-lab.html?auto in the browser. The lab:

1. compiles `sheet.png` into a MindAR target (about 25 seconds);
2. films the sheet with a simulated phone camera from 16 views (near, far, tilted, turned, dim, out of focus, close on a corner) and 5 moving sequences, and runs MindAR's own detector and tracker on each;
3. shows a table with the tracked points and how far MindAR's idea of the page corners is from the real corners.

Every row should say PASS. If one fails, change the sheet (for example, a different seed or bolder shapes) and start again from step 1.

When everything passes, click **Save**. The lab writes the compiled target to `src/assets/sheet/sheet.mind`. To test another image without saving it, add `&img=/private/other.png` to the address.

## 3. Check it in the app

Open http://localhost:5173/?fakecam&debug and tap **Start AR**. The simulated camera films the new sheet on a 16-second loop. The blue page fill should sit exactly on the paper whenever the camera holds still.

## 4. Print, commit, deploy

1. Print `private/ar-sheet.pdf` on A4 at 100% ("Actual size", never "Fit to page"). Black and white is fine. Matte paper tracks better than glossy.
2. Commit `src/assets/sheet/sheet.png`, `paper.jpg` and `sheet.mind`, and push to `main`. The deploy takes a few minutes.
3. Test the new printout with the phone against the live site.
