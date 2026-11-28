'use strict';

/**
 * Builds both published packages from the one source tree.
 *
 *   src/core    shared engine (no platform imports)
 *   src/react   shared React binding
 *   src/native  React Native scanner   -> packages/react-native
 *   src/web     browser scanner        -> packages/web
 *
 * The engine is compiled INTO each package rather than published on its own, so
 * an app installs exactly one package and can never mix versions of the two.
 * Each package gets `dist/` (compiled) and `src/` (sources, for source maps).
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const build = path.join(root, 'build');

const packages = {
  'react-native': ['core', 'react', 'native'],
  web: ['core', 'web'],
};

function run() {
  fs.rmSync(build, { recursive: true, force: true });
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
  execFileSync(process.execPath, [tsc, '-p', path.join(root, 'tsconfig.json')], { stdio: 'inherit' });

  for (const [name, parts] of Object.entries(packages)) {
    const target = path.join(root, 'packages', name);
    for (const folder of ['dist', 'src']) fs.rmSync(path.join(target, folder), { recursive: true, force: true });
    for (const part of parts) {
      fs.cpSync(path.join(build, part), path.join(target, 'dist', part), { recursive: true });
      fs.cpSync(path.join(root, 'src', part), path.join(target, 'src', part), { recursive: true });
    }
    fs.copyFileSync(path.join(root, 'LICENSE'), path.join(target, 'LICENSE'));
  }
  fs.rmSync(build, { recursive: true, force: true });
}

run();
