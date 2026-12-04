'use strict';

/**
 * What gets published. These tests are the guarantee that the two packages
 * stay separate and complete.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const packages = {
  'react-native': { name: 'react-native-liveness', parts: ['core', 'native', 'react'], entry: 'native' },
  web: { name: 'liveness-web', parts: ['core', 'web'], entry: 'web' },
};

const manifest = (name) => JSON.parse(fs.readFileSync(path.join(root, 'packages', name, 'package.json'), 'utf8'));

function files(dir, suffix) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(full, suffix));
    else if (!suffix || entry.name.endsWith(suffix)) out.push(full);
  }
  return out;
}

/** Module names a compiled file loads, relative imports left out. */
function externalImports(file) {
  const source = fs.readFileSync(file, 'utf8');
  const found = new Set();
  for (const match of source.matchAll(/(?:require|import)\(\s*["']([^"']+)["']\s*\)/g)) {
    if (!match[1].startsWith('.')) found.add(match[1]);
  }
  return [...found];
}

test('every manifest, the SDK constant and the changelog carry the same version', () => {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  for (const key of Object.keys(packages)) {
    assert.equal(manifest(key).version, version, `packages/${key}`);
    const { SDK_VERSION } = require(path.join(root, 'packages', key, 'dist', 'core', 'version.js'));
    assert.equal(SDK_VERSION, version, `SDK_VERSION in packages/${key}`);
  }
  const changelog = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## [${version}]`), `CHANGELOG.md has a section for ${version}`);
});

test('each package has its own name, entry point and README', () => {
  for (const [key, expected] of Object.entries(packages)) {
    const pkg = manifest(key);
    const dir = path.join(root, 'packages', key);
    assert.equal(pkg.name, expected.name);
    assert.equal(pkg.license, 'MIT');
    assert.equal(pkg.publishConfig.access, 'public');
    assert.equal(pkg.repository.directory, `packages/${key}`);
    for (const field of [pkg.main, pkg.types, pkg.exports['.'].default, pkg.exports['.'].types]) {
      assert.ok(fs.existsSync(path.join(dir, field)), `${key}: ${field} exists`);
    }
    assert.ok(pkg.main.includes(`/${expected.entry}/`), `${key} opens on its own platform`);
    assert.ok(fs.readFileSync(path.join(dir, 'README.md'), 'utf8').includes(expected.name));
    assert.ok(fs.existsSync(path.join(dir, 'LICENSE')));
    assert.ok(pkg.keywords.includes('liveness-detection') && pkg.keywords.includes('face-liveness'));
  }
});

test('the two packages contain the same engine and nothing of each other', () => {
  for (const [key, expected] of Object.entries(packages)) {
    const dist = path.join(root, 'packages', key, 'dist');
    assert.deepEqual(fs.readdirSync(dist).sort(), expected.parts, `${key} ships exactly ${expected.parts}`);
  }

  const coreOf = (key) => path.join(root, 'packages', key, 'dist', 'core');
  const names = files(coreOf('web'), '.js').map((file) => path.relative(coreOf('web'), file));
  assert.ok(names.length > 8);
  for (const name of names) {
    assert.equal(
      fs.readFileSync(path.join(coreOf('web'), name), 'utf8'),
      fs.readFileSync(path.join(coreOf('react-native'), name), 'utf8'),
      `core/${name} is identical in both packages`,
    );
  }
});

test('the engine imports nothing but itself', () => {
  for (const file of files(path.join(root, 'packages', 'web', 'dist', 'core'), '.js')) {
    assert.deepEqual(externalImports(file), [], path.basename(file));
  }
});

test('each package depends only on its own platform', () => {
  const imports = (key) => {
    const found = new Set();
    for (const file of files(path.join(root, 'packages', key, 'dist'), '.js')) {
      for (const name of externalImports(file)) found.add(name);
    }
    return [...found].sort();
  };

  assert.deepEqual(imports('web'), ['@mediapipe/tasks-vision']);
  assert.deepEqual(imports('react-native'), [
    'react',
    'react-native',
    'react-native-vision-camera',
    'react-native-vision-camera-face-detector',
    'react/jsx-runtime',
  ]);

  // Everything a package imports is declared. MediaPipe comes with the web package,
  // so an app always gets the version whose WASM the scanner loads.
  assert.deepEqual(Object.keys(manifest('web').dependencies), ['@mediapipe/tasks-vision']);
  assert.equal(manifest('web').peerDependencies, undefined, 'the web package asks the app for nothing');
  const nativePeers = Object.keys(manifest('react-native').peerDependencies);
  for (const name of ['react', 'react-native', 'react-native-vision-camera', 'react-native-vision-camera-face-detector']) {
    assert.ok(nativePeers.includes(name), `${name} is a peer dependency`);
  }
  // VisionCamera cannot run without these two, so an install that lacks them should warn.
  assert.ok(nativePeers.includes('react-native-nitro-modules'));
  assert.ok(nativePeers.includes('react-native-nitro-image'));
  // Detection runs natively: no worklets runtime or Babel plugin is asked of the app.
  assert.ok(!nativePeers.some((name) => name.includes('worklets')), 'no worklets library is required');
  assert.equal(manifest('react-native').dependencies, undefined, 'react-native has no runtime dependencies');
});

test('the default MediaPipe WASM is pinned to the version this package is tested with', () => {
  const web = require(path.join(root, 'packages', 'web', 'dist', 'web', 'index.js'));
  const installed = JSON.parse(
    fs.readFileSync(path.join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'package.json'), 'utf8'),
  ).version;
  assert.equal(web.MEDIAPIPE_VERSION, installed, 'update MEDIAPIPE_VERSION when the MediaPipe dev dependency changes');
  assert.ok(web.DEFAULT_WASM_PATH.includes('@' + installed + '/wasm'), web.DEFAULT_WASM_PATH);
  assert.ok(!web.DEFAULT_WASM_PATH.includes('latest'), 'never "latest": a new upstream release must not change deployed pages');
  // An exact version, not a range: the JavaScript an app installs is then always the
  // version whose WASM the scanner downloads, whatever MediaPipe releases later.
  assert.equal(manifest('web').dependencies['@mediapipe/tasks-vision'], installed, 'MediaPipe is pinned to an exact version');
  const rootManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(rootManifest.devDependencies['@mediapipe/tasks-vision'], installed, 'the tests run against that exact version');
});

test('the web package can be imported where there is no page (server rendering)', () => {
  const web = require(path.join(root, 'packages', 'web', 'dist', 'web', 'index.js'));
  assert.equal(typeof web.mountFaceScanner, 'function');
  assert.equal(typeof web.LivenessEngine, 'function');
  assert.equal(typeof web.fromMediaPipe, 'function');
});

test('npm pack ships the build, the sources, the README and the licence, and nothing else', () => {
  for (const key of Object.keys(packages)) {
    const cwd = path.join(root, 'packages', key);
    const output = execSync('npm pack --dry-run --json --ignore-scripts', { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const packed = JSON.parse(output)[0].files.map((file) => file.path.replace(/\\/g, '/'));
    const top = new Set(packed.map((file) => file.split('/')[0]));
    assert.deepEqual([...top].sort(), ['LICENSE', 'README.md', 'dist', 'package.json', 'src'], key);
    assert.ok(packed.includes(manifest(key).main), `${key}: entry point is packed`);
    assert.ok(packed.some((file) => file.startsWith('src/core/engine.ts')), `${key}: sources are packed for source maps`);
    assert.ok(!packed.some((file) => /test|example|node_modules/.test(file)), `${key}: no tests or examples`);
  }
});
