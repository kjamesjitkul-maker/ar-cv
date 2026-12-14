import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset URLs: the same build works at https://<user>.github.io/ar-cv/
  // now and at the root of a custom domain later. Rules that come with it:
  // import runtime files (for example the .mind target with ?url) instead of
  // building URLs from import.meta.env.BASE_URL, and keep one root index.html.
  base: './',
  build: {
    // Vite 8's default targets Safari/iOS 16.4+. Adding safari16 and ios16 also
    // lowers newer syntax for older iPhones still on iOS 16.0 to 16.3.
    target: ['chrome111', 'edge111', 'firefox114', 'safari16', 'ios16'],
    // MindAR's bundle (TensorFlow.js inside) is about 1.3 MB minified and only
    // loads on demand, so warn only for chunks bigger than that.
    chunkSizeWarningLimit: 1500,
  },
});
