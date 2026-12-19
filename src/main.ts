// Start-up. The landing card is plain HTML in index.html, so it shows before any
// of this runs; three.js, MindAR and the map load later, in the background.
//
// Address bar switches:
//   ?preview   open the no-camera view straight away (handy while designing the map)
//   ?debug     sheet outline, axes, allowed space and a frame-rate panel
//   ?check     the Phase 0 diagnostics page
//   ?fakecam   (npm run dev only) a simulated camera filming the printed sheet;
//              ?fakecam=denied and ?fakecam=none simulate a refused or missing camera
//   ?fakeroom  (npm run dev only) a simulated engine filming a made-up room, for the room view
//              ("No CV? Place it in your room"); =stuck, =plain, =denied, =nomobile, =engine and
//              =nomotion simulate what can go wrong (src/dev/fake-xr.ts)
//   ?mincf= ?beta= ?smooth= ?face=   tracking and smoothing settings, see src/config.ts

// Fonts are bundled with the app, nothing loads from a font service. Sanchez is the CV's own heading font.
import '@fontsource-variable/geist/index.css';
import '@fontsource/sanchez/latin-400.css';
import './styles/app.css';
import { App } from './app';

async function boot(): Promise<void> {
  const params = new URLSearchParams(location.search);
  if (params.has('check')) {
    await import('./check/check-page');
    return;
  }
  // Vite replaces import.meta.env.DEV with false in production builds, so this is left out of them.
  if (import.meta.env.DEV && params.has('fakecam')) {
    const { installFakeCamera } = await import('./dev/fake-camera');
    installFakeCamera(params.get('fakecam') ?? '');
  }
  if (import.meta.env.DEV && params.has('fakeroom')) {
    const { installFakeXr } = await import('./dev/fake-xr');
    installFakeXr(params.get('fakeroom') ?? '');
  }
  new App().start();
}

void boot();
