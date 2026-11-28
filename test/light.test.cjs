'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { exposureBrightness, lumaBrightness, rgbaBrightness } = require('../packages/react-native/dist/core/index.js');

const close = (actual, expected, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

test('a uniform luma plane reads as its own level', () => {
  close(lumaBrightness(new Uint8Array(640 * 480).fill(0), 640, 480), 0);
  close(lumaBrightness(new Uint8Array(640 * 480).fill(128), 640, 480), 128 / 255);
  close(lumaBrightness(new Uint8Array(640 * 480).fill(255), 640, 480), 1);
});

test('only the luma plane is read, even when chroma follows it in the buffer', () => {
  // YUV 4:2:0: a dark luma plane followed by bright chroma bytes.
  const frame = new Uint8Array(640 * 480 * 1.5).fill(250);
  frame.fill(20, 0, 640 * 480);
  close(lumaBrightness(frame, 640, 480), 20 / 255);
});

test('the middle of the picture decides, not a bright strip along the top or bottom', () => {
  const frame = new Uint8Array(640 * 480).fill(30);
  frame.fill(255, 0, 640 * 480 * 0.15); // a window at the top of the shot
  frame.fill(255, 640 * 480 * 0.85); // a lamp at the bottom
  close(lumaBrightness(frame, 640, 480), 30 / 255);
});

test('samples are spread across columns, so a dark half is averaged in', () => {
  const frame = new Uint8Array(640 * 480);
  for (let row = 0; row < 480; row += 1) frame.fill(200, row * 640 + 320, (row + 1) * 640); // right half bright
  close(lumaBrightness(frame, 640, 480), 100 / 255, 0.06);
});

test('a buffer that cannot be a frame of that size is refused', () => {
  assert.equal(lumaBrightness(new Uint8Array(100), 640, 480), null);
  assert.equal(lumaBrightness(new Uint8Array(640 * 480), 0, 480), null);
  assert.equal(lumaBrightness(new Uint8Array(64), 8, 8), null, 'too few pixels to trust');
  assert.equal(lumaBrightness(new Uint8Array(640 * 480), Number.NaN, 480), null);
});

test('canvas pixels are weighted the way the eye sees brightness', () => {
  const rgba = (r, g, b, n = 16) => {
    const pixels = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i += 1) pixels.set([r, g, b, 255], i * 4);
    return pixels;
  };
  close(rgbaBrightness(rgba(0, 0, 0)), 0);
  close(rgbaBrightness(rgba(255, 255, 255)), 1);
  close(rgbaBrightness(rgba(128, 128, 128)), 128 / 255);
  assert.ok(rgbaBrightness(rgba(0, 255, 0)) > rgbaBrightness(rgba(255, 0, 0)), 'green reads brighter than red');
  assert.ok(rgbaBrightness(rgba(255, 0, 0)) > rgbaBrightness(rgba(0, 0, 255)), 'red reads brighter than blue');
  assert.equal(rgbaBrightness(new Uint8ClampedArray(0)), null);
});

test('a camera exposure read-out becomes a light level: longer shutter and higher ISO mean a darker scene', () => {
  // f/2 at 1/64 s and ISO 100 is exposure value 8, which sits in the middle of the scale.
  close(exposureBrightness(100, 1 / 64, 2), 0.5, 1e-9);
  const office = exposureBrightness(200, 1 / 60, 2);
  const livingRoom = exposureBrightness(800, 1 / 30, 2);
  const televisionOnly = exposureBrightness(3200, 1 / 30, 2);
  const sunlight = exposureBrightness(50, 1 / 2000, 2);
  assert.ok(office > livingRoom && livingRoom > televisionOnly, 'darker scenes read lower');
  assert.ok(livingRoom > 0.18, `an ordinary room (${livingRoom}) is above the default "too dark" limit`);
  assert.ok(televisionOnly < 0.18, `a room lit by a screen (${televisionOnly}) is below it`);
  assert.ok(sunlight > office && sunlight < 0.92, `daylight (${sunlight}) is bright but not "too bright"`);
  // A wider lens gathers more light for the same settings, so the scene itself was darker.
  assert.ok(exposureBrightness(400, 1 / 30, 1.8) < exposureBrightness(400, 1 / 30, 2.4));
  // The scale is clamped.
  assert.equal(exposureBrightness(1e9, 10, 2), 0);
  assert.equal(exposureBrightness(1, 1e-9, 2), 1);
});

test('a camera that reports no exposure gives no light level rather than a wrong one', () => {
  assert.equal(exposureBrightness(0, 1 / 30, 2), null);
  assert.equal(exposureBrightness(400, 0, 2), null);
  assert.equal(exposureBrightness(-100, 1 / 30, 2), null);
  assert.equal(exposureBrightness(Number.NaN, 1 / 30, 2), null);
  assert.equal(exposureBrightness(400, Number.POSITIVE_INFINITY, 2), null);
  assert.equal(exposureBrightness(undefined, undefined), null);
  // An unknown lens falls back to a typical phone aperture instead of failing.
  assert.equal(exposureBrightness(100, 1 / 64, 0), exposureBrightness(100, 1 / 64, 2));
  assert.equal(exposureBrightness(100, 1 / 64, Number.NaN), exposureBrightness(100, 1 / 64));
});
