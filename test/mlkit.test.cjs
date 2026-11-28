'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  defaultYawSign,
  detectionOptions,
  fromMLKitFace,
  viewProjection,
} = require('../packages/react-native/dist/native/mlkit.js');

/** Leaves positions as they are: the detector's numbers are already fractions of the preview. */
const asIs = (bounds) => bounds;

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
  assert.deepEqual(fromMLKitFace(face(), { yawSign: 1, project: asIs }), {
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
  const flipped = fromMLKitFace(face(), { yawSign: -1, project: asIs });
  assert.equal(flipped.yaw, -12);
  assert.equal(flipped.pitch, -4);
  assert.equal(flipped.roll, 2);
  assert.equal(defaultYawSign('android'), 1);
  assert.equal(defaultYawSign('ios'), 1);
});

test('"not computed" probabilities and tracking ids become unknown, not zero', () => {
  const result = fromMLKitFace(
    face({ leftEyeOpenProbability: -1, rightEyeOpenProbability: -1, smilingProbability: -1, trackingId: -1 }),
    { yawSign: 1, project: asIs },
  );
  assert.ok(!('leftEyeOpen' in result));
  assert.ok(!('rightEyeOpen' in result));
  assert.ok(!('smile' in result));
  assert.ok(!('trackingId' in result));

  const missing = fromMLKitFace(
    face({ leftEyeOpenProbability: undefined, smilingProbability: Number.NaN, trackingId: undefined }),
    { yawSign: 1, project: asIs },
  );
  assert.ok(!('leftEyeOpen' in missing));
  assert.ok(!('smile' in missing));
  assert.equal(missing.rightEyeOpen, 0.8);
  // A real zero is a real reading.
  assert.equal(fromMLKitFace(face({ smilingProbability: 0, trackingId: 0 }), { yawSign: 1, project: asIs }).smile, 0);
  assert.equal(fromMLKitFace(face({ trackingId: 0 }), { yawSign: 1, project: asIs }).trackingId, 0);
});

test('positions are mapped onto the preview the user sees', () => {
  // A 200 x 260 preview that mirrors the picture and shows it at twice the size, shifted up by 20.
  const toView = (point) => ({ x: 200 - point.x * 2, y: point.y * 2 - 20 });
  const project = viewProjection(toView, 200, 260);
  const result = fromMLKitFace(face({ bounds: { x: 20, y: 30, width: 50, height: 65 } }), { yawSign: 1, project });
  // Left edge 20 lands at 160 and right edge 70 at 60: the mirror swaps them, and the box still has positive size.
  assert.deepEqual(result.bounds, { x: 0.3, y: 40 / 260, width: 0.5, height: 0.5 });

  // A face partly outside the preview keeps its real position, beyond 0..1.
  const outside = fromMLKitFace(face({ bounds: { x: 90, y: 0, width: 40, height: 40 } }), { yawSign: 1, project });
  assert.ok(outside.bounds.x < 0);
  assert.ok(outside.bounds.y < 0);
});

test('a preview that is not laid out, or a conversion that fails, drops the face', () => {
  const toView = (point) => point;
  assert.equal(fromMLKitFace(face(), { yawSign: 1, project: viewProjection(toView, 0, 260) }), null);
  assert.equal(fromMLKitFace(face(), { yawSign: 1, project: viewProjection(toView, 200, Number.NaN) }), null);
  const broken = viewProjection(() => ({ x: Number.NaN, y: 0 }), 200, 260);
  assert.equal(fromMLKitFace(face(), { yawSign: 1, project: broken }), null);
  assert.equal(fromMLKitFace(face(), { yawSign: 1, project: () => null }), null);
});

test('without a projection, positions are divided by the size of the image the detector analysed', () => {
  const pixels = face({ bounds: { x: 120, y: 160, width: 240, height: 320 }, frameWidth: 480, frameHeight: 640 });
  assert.deepEqual(fromMLKitFace(pixels, { yawSign: 1 }).bounds, { x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
  // Without the image size there is nothing sensible to return.
  assert.equal(fromMLKitFace(face({ bounds: { x: 120, y: 160, width: 240, height: 320 } }), { yawSign: 1 }), null);
  assert.equal(fromMLKitFace({ ...pixels, frameWidth: 0 }, { yawSign: 1 }), null);
});

test('unusable detector output is dropped', () => {
  const options = { yawSign: 1, project: asIs };
  assert.equal(fromMLKitFace(null, options), null);
  assert.equal(fromMLKitFace(undefined, options), null);
  assert.equal(fromMLKitFace({}, options), null);
  assert.equal(fromMLKitFace(face({ yawAngle: Number.NaN }), options), null);
  assert.equal(fromMLKitFace(face({ pitchAngle: undefined }), options), null);
  assert.equal(fromMLKitFace(face({ bounds: { x: 0, y: 0, width: 0, height: 0.2 } }), options), null);
  assert.equal(fromMLKitFace(face({ bounds: { x: 'a', y: 0, width: 1, height: 1 } }), options), null);
});

test('detection options ask for camera coordinates, classification and tracking, and nothing the scanner does not use', () => {
  assert.deepEqual(detectionOptions(), {
    performanceMode: 'accurate',
    runClassifications: true,
    runLandmarks: false,
    runContours: false,
    trackingEnabled: true,
    autoMode: true,
    cameraFacing: 'front',
    outputResolution: 'preview',
  });
  assert.equal(detectionOptions('fast').performanceMode, 'fast');
});
