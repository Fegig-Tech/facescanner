'use strict';

/**
 * Builds and serves the browser example:  npm run example:web
 * Then open http://localhost:5173 (camera access works on localhost without https).
 */

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const esbuild = require('esbuild');

const root = __dirname;
const outfile = path.join(root, 'main.js');
const port = Number(process.env.PORT || 5173);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.map': 'application/json' };

async function main() {
  const result = await esbuild.build({
    entryPoints: [path.join(root, 'main.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    target: 'es2020',
    sourcemap: true,
    metafile: true,
    logLevel: 'warning',
  });
  const bytes = Object.values(result.metafile.outputs).find((o) => o.entryPoint)?.bytes ?? 0;
  console.log(`built examples/web/main.js (${(bytes / 1024).toFixed(0)} kB, MediaPipe JS included; WASM and model load at runtime)`);
  if (process.argv.includes('--build-only')) return;

  http
    .createServer((request, response) => {
      const name = request.url.split('?')[0] === '/' ? '/index.html' : request.url.split('?')[0];
      const file = path.join(root, path.normalize(name));
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        response.writeHead(404).end('not found');
        return;
      }
      response.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(response);
    })
    .listen(port, () => console.log(`FaceScanner web example: http://localhost:${port}`));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
