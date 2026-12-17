import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/**
 * Dev server only: lets tools/target-lab.html save the compiled tracking target
 * into the project. It writes one fixed file and never runs in a build.
 */
function saveTargetPlugin(): Plugin {
  const targetFile = fileURLToPath(new URL('./src/assets/sheet/sheet.mind', import.meta.url));
  const maxBytes = 20 * 1024 * 1024;
  return {
    name: 'ar-cv:save-target',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__save-target', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('POST only');
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size <= maxBytes) chunks.push(chunk);
        });
        req.on('end', () => {
          if (size > maxBytes) {
            res.statusCode = 413;
            res.end('too big');
            return;
          }
          writeFile(targetFile, Buffer.concat(chunks)).then(
            () => res.end(`saved ${size} bytes to src/assets/sheet/sheet.mind`),
            (error: unknown) => {
              res.statusCode = 500;
              res.end(String(error));
            },
          );
        });
      });
    },
  };
}

/**
 * The 8th Wall engine (src/ar/session-xr.ts) is loaded with a script tag, and it loads its room tracking
 * part from beside itself, so its files are served as they are at xr/ next to the page: by the dev server,
 * and copied into the build. Its licence asks for its notices to travel with it, so LICENSE goes too.
 */
const XR_FILES: Record<string, string> = { 'xr.js': 'xr.js', 'xr-slam.js': 'xr-slam.js', 'LICENSE.txt': 'LICENSE' };

function xrEnginePlugin(): Plugin {
  const dist = fileURLToPath(new URL('./node_modules/@8thwall/engine-binary/dist/', import.meta.url));
  return {
    name: 'ar-cv:xr-engine',
    configureServer(server) {
      server.middlewares.use('/xr/', (req, res, next) => {
        const name = (req.url ?? '').split('?')[0].replace(/^\//, '');
        const file = XR_FILES[name];
        if (!file) {
          next();
          return;
        }
        res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'text/plain; charset=utf-8');
        createReadStream(dist + file).pipe(res);
      });
    },
    async generateBundle() {
      for (const [name, file] of Object.entries(XR_FILES)) {
        this.emitFile({ type: 'asset', fileName: `xr/${name}`, source: await readFile(dist + file) });
      }
    },
  };
}

export default defineConfig({
  // Relative asset URLs: the same build works at https://<user>.github.io/ar-cv/
  // now and at the root of a custom domain later. Rules that come with it:
  // import runtime files (for example the .mind target with ?url) instead of
  // building URLs from import.meta.env.BASE_URL, and keep one root index.html.
  base: './',
  plugins: [saveTargetPlugin(), xrEnginePlugin()],
  build: {
    // Vite 8's default targets Safari/iOS 16.4+. Adding safari16 and ios16 also
    // lowers newer syntax for older iPhones still on iOS 16.0 to 16.3.
    target: ['chrome111', 'edge111', 'firefox114', 'safari16', 'ios16'],
    // MindAR's bundle (TensorFlow.js inside) is about 1.3 MB minified and only
    // loads on demand, so warn only for chunks bigger than that.
    chunkSizeWarningLimit: 1500,
  },
});
