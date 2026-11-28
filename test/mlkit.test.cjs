'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultYawSign, detectionOptions, fromMLKitFace } = require('../packages/react-native/dist/native/mlkit.js');

const face = (overrides = {}) => ({
  bounds: { x: 0.25, y: 0.3, width: 0.5, height: 0.4 },
  yawAngle: 12,
  pitchAngle: -4,
  rollAngle: 2,
  leftEyeOpenProbability: 0.9,
  rightEyeOpenProbability: 0.8,
  smilingProbability: 0.1,
  trackingId: 7,
  ...overrides,
});

test('a normal face converts field for field', () => {
  assert.deepEqual(fromMLKitFace(face(), { yawSign: 1 }), {
    bounds: { x: 0.25, y: 0.3, width: 0.5, height: 0.4 },
    yaw: 12,
    pitch: -4,
    roll: 2,
    leftEyeOpen: 0.9,
    rightEyeOpen: 0.8,
    smile: 0.1,
    trackingId: 7,
  });
});

test('yaw follows the platform sign; pitch and roll do not', () => {
  const flipped = fromMLKitFace(face(), { yawSign: -1 });
  assert.equal(flipped.yaw, -12);
  assert.equal(flipped.pitch, -4);
  assert.equal(flipped.roll, 2);
  assert.equal(defaultYawSign('android'), 1);
  assert.equal(defaultYawSign('ios'), 1);
});

test('"not computed" probabilities and tracking ids become unknown, not zero', () => {
  const result = fromMLKitFace(
    face({ leftEyeOpenProbability: -1, rightEyeOpenProbability: -1, smilingProbability: -1, trackingId: -1 }),
    { yawSign: 1 },
  );
  assert.ok(!('leftEyeOpen' in result));
  assert.ok(!('rightEyeOpen' in result));
  assert.ok(!('smile' in result));
  assert.ok(!('trackingId' in result));

  const missing = fromMLKitFace(
    face({ leftEyeOpenProbability: undefined, smilingProbability: Number.NaN, trackingId: undefined }),
    { yawSign: 1 },
  );
  assert.ok(!('leftEyeOpen' in missing));
  assert.ok(!('smile' in missing));
  assert.equal(missing.rightEyeOpen, 0.8);
  // A real zero is a real reading.
  assert.equal(fromMLKitFace(face({ smilingProbability: 0, trackingId: 0 }), { yawSign: 1 }).smile, 0);
  assert.equal(fromMLKitFace(face({ trackingId: 0 }), { yawSign: 1 }).trackingId, 0);
});

test('pixel bounds (detector without autoMode) are scaled by the upright frame', () => {
  const pixels = face({ bounds: { x: 120, y: 160, width: 240, height: 320 } });
  // The sensor frame is landscape 640x480; upright it is 480 wide and 640 tall.
  const result = fromMLKitFace(pixels, { yawSign: 1, frameWidth: 640, frameHeight: 480 });
  assert.deepEqual(result.bounds, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  // Without the frame size there is nothing sensible to return.
  assert.equal(fromMLKitFace(pixels, { yawSign: 1 }), null);
  assert.equal(fromMLKitFace(pixels, { yawSign: 1, frameWidth: 0, frameHeight: 0 }), null);
});

test('unusable detector output is dropped', () => {
  assert.equal(fromMLKitFace(null, { yawSign: 1 }), null);
  assert.equal(fromMLKitFace(undefined, { yawSign: 1 }), null);
  assert.equal(fromMLKitFace({}, { yawSign: 1 }), null);
  assert.equal(fromMLKitFace(face({ yawAngle: Number.NaN }), { yawSign: 1 }), null);
  assert.equal(fromMLKitFace(face({ pitchAngle: undefined }), { yawSign: 1 }), null);
  assert.equal(fromMLKitFace(face({ bounds: { x: 0, y: 0, width: 0, height: 0.2 } }), { yawSign: 1 }), null);
  assert.equal(fromMLKitFace(face({ bounds: { x: 'a', y: 0, width: 1, height: 1 } }), { yawSign: 1 }), null);
});

test('detection options ask for normalised bounds, classification and tracking', () => {
  assert.deepEqual(detectionOptions(), {
    performanceMode: 'accurate',
    landmarkMode: 'all',
    contourMode: 'none',
    classificationMode: 'all',
    trackingEnabled: true,
    autoMode: true,
    cameraFacing: 'front',
  });
  assert.equal(detectionOptions('fast').performanceMode, 'fast');
});
