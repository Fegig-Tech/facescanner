'use strict';

/**
 * Prints how much code each package adds to an app:  npm run size
 *
 * Platform libraries the app already has (React, React Native, VisionCamera,
 * MediaPipe) are left out: the number is this SDK's own minified code.
 */

const path = require('node:path');
const zlib = require('node:zlib');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const entries = [
  ['@fegig-tech/facescanner-react-native', 'src/native/index.ts', ['react', 'react/jsx-runtime', 'react-native', 'react-native-vision-camera', 'react-native-vision-camera-face-detector']],
  ['@fegig-tech/facescanner-web', 'src/web/index.ts', ['@mediapipe/tasks-vision']],
  ['engine only (shared core)', 'src/core/index.ts', []],
];

async function main() {
  for (const [name, entry, external] of entries) {
    const result = await esbuild.build({
      entryPoints: [path.join(root, entry)],
      bundle: true,
      minify: true,
      format: 'esm',
      write: false,
      external,
      jsx: 'automatic',
      logLevel: 'silent',
    });
    const code = result.outputFiles[0].contents;
    const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
    console.log(`${name.padEnd(40)} ${kb(code.length).padStart(9)} minified  ${kb(zlib.gzipSync(code).length).padStart(8)} gzipped`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
