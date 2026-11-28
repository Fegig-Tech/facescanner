'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { anglesFromMatrix, fromMediaPipe } = require('../packages/web/dist/web/mediapipe.js');
const { LivenessEngine } = require('../packages/web/dist/core/index.js');

const rad = (degrees) => (degrees * Math.PI) / 180;
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`);

/** Column-major 4x4 from three basis columns, placed 40 cm in front of the camera. */
function matrix(right, up, forward) {
  return { data: [...right, 0, ...up, 0, ...forward, 0, 0, 0, -40, 1] };
}
const identity = () => matrix([1, 0, 0], [0, 1, 0], [0, 0, 1]);
const turned = (degrees) => {
  const a = rad(degrees);
  return matrix([Math.cos(a), 0, -Math.sin(a)], [0, 1, 0], [Math.sin(a), 0, Math.cos(a)]);
};
const raised = (degrees) => {
  const a = rad(degrees);
  return matrix([1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]);
};
const tilted = (degrees) => {
  const a = rad(degrees);
  return matrix([Math.cos(a), Math.sin(a), 0], [-Math.sin(a), Math.cos(a), 0], [0, 0, 1]);
};

/** A square of landmarks: enough for the adapter to measure the face box. */
const box = (x, y, size) => [
  { x, y },
  { x: x + size, y },
  { x, y: y + size },
  { x: x + size, y: y + size },
  { x: x + size / 2, y: y + size / 2 },
];
const shapes = (scores) => ({
  categories: Object.entries(scores).map(([categoryName, score]) => ({ categoryName, score })),
});

test('a face looking straight at the camera reads zero on every axis', () => {
  const angles = anglesFromMatrix(identity().data);
  close(angles.yaw, 0, 'yaw');
  close(angles.pitch, 0, 'pitch');
  close(angles.roll, 0, 'roll');
});

test('each rotation lands on its own axis with the engine\'s sign', () => {
  // Nose towards the image's right = the user's own left = positive yaw.
  close(anglesFromMatrix(turned(25).data).yaw, 25, 'yaw');
  close(anglesFromMatrix(turned(-25).data).yaw, -25, 'yaw');
  close(anglesFromMatrix(turned(25).data).pitch, 0, 'pitch stays level');

  // Nose upwards = positive pitch.
  close(anglesFromMatrix(raised(18).data).pitch, 18, 'pitch');
  close(anglesFromMatrix(raised(-18).data).pitch, -18, 'pitch');
  close(anglesFromMatrix(raised(18).data).yaw, 0, 'yaw stays centred');

  close(anglesFromMatrix(tilted(12).data).roll, 12, 'roll');
  close(anglesFromMatrix(tilted(12).data).yaw, 0, 'yaw');
});

test('a malformed transform is rejected instead of producing NaN angles', () => {
  assert.equal(anglesFromMatrix([1, 0, 0]), null);
  assert.equal(anglesFromMatrix(null), null);
  const broken = identity().data;
  broken[8] = Number.NaN;
  assert.equal(anglesFromMatrix(broken), null);
});

test('the face box is the extent of the landmarks', () => {
  const [face] = fromMediaPipe({
    faceLandmarks: [box(0.3, 0.2, 0.4)],
    facialTransformationMatrixes: [identity()],
  });
  close(face.bounds.x, 0.3, 'x');
  close(face.bounds.y, 0.2, 'y');
  close(face.bounds.width, 0.4, 'width');
  close(face.bounds.height, 0.4, 'height');
  assert.ok(!('trackingId' in face), 'MediaPipe has no tracking ids');
  assert.ok(!('leftEyeOpen' in face), 'no blendshapes, no eye reading');
});

test('blendshape scores are stretched onto the probabilities the engine expects', () => {
  const read = (scores, options) =>
    fromMediaPipe(
      {
        faceLandmarks: [box(0.3, 0.2, 0.4)],
        facialTransformationMatrixes: [identity()],
        faceBlendshapes: [shapes(scores)],
      },
      options,
    )[0];

  const open = read({ eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05, mouthSmileLeft: 0.02, mouthSmileRight: 0.04 });
  assert.ok(open.leftEyeOpen > 0.9 && open.rightEyeOpen > 0.9);
  assert.ok(open.smile < 0.1);

  // A shut eye and a clear smile both read about 0.6 from MediaPipe.
  const expressive = read({ eyeBlinkLeft: 0.6, eyeBlinkRight: 0.62, mouthSmileLeft: 0.6, mouthSmileRight: 0.6 });
  assert.ok(expressive.leftEyeOpen < 0.1 && expressive.rightEyeOpen < 0.1);
  assert.ok(expressive.smile > 0.8);

  const saturated = read({ eyeBlinkLeft: 1, eyeBlinkRight: 1, mouthSmileLeft: 1, mouthSmileRight: 1 });
  assert.equal(saturated.leftEyeOpen, 0);
  assert.equal(saturated.smile, 1);

  const custom = read({ eyeBlinkLeft: 0.5, eyeBlinkRight: 0.5, mouthSmileLeft: 0.5, mouthSmileRight: 0.5 }, { blinkGain: 1, smileGain: 1 });
  close(custom.leftEyeOpen, 0.5, 'gain 1 leaves the score as it is');
  close(custom.smile, 0.5, 'gain 1 leaves the score as it is');

  // One smile corner missing: no smile reading rather than half of one.
  assert.ok(!('smile' in read({ mouthSmileLeft: 0.9 })));
});

test('invertYaw and invertPitch flip only their own axis', () => {
  const input = { faceLandmarks: [box(0.3, 0.2, 0.4)], facialTransformationMatrixes: [turned(20)] };
  close(fromMediaPipe(input)[0].yaw, 20, 'yaw');
  close(fromMediaPipe(input, { invertYaw: true })[0].yaw, -20, 'inverted yaw');

  const up = { faceLandmarks: [box(0.3, 0.2, 0.4)], facialTransformationMatrixes: [raised(15)] };
  close(fromMediaPipe(up, { invertPitch: true })[0].pitch, -15, 'inverted pitch');
  close(fromMediaPipe(up, { invertYaw: true })[0].pitch, 15, 'pitch untouched by invertYaw');
});

test('faces without a pose or without landmarks are skipped; empty results are fine', () => {
  assert.deepEqual(fromMediaPipe(null), []);
  assert.deepEqual(fromMediaPipe({}), []);
  assert.deepEqual(fromMediaPipe({ faceLandmarks: [] }), []);
  const partial = fromMediaPipe({
    faceLandmarks: [box(0.1, 0.1, 0.2), [], box(0.5, 0.3, 0.3)],
    facialTransformationMatrixes: [undefined, identity(), identity()],
  });
  assert.equal(partial.length, 1);
  close(partial[0].bounds.x, 0.5, 'only the complete face survives');
});

test('a MediaPipe stream drives the engine through a blink and a turn', () => {
  const engine = new LivenessEngine({ actions: ['blink', 'turn_left'], randomize: false, finalCapture: false });
  let now = 1_000_000;
  const frame = (pose, scores = {}) => {
    now += 66;
    const result = {
      // A 16:9 webcam frame: the face is 0.28 of the width, half of the square preview.
      faceLandmarks: [box(0.36, 0.25, 0.28).map((p, i) => (i === 2 || i === 3 ? { x: p.x, y: 0.75 } : p))],
      facialTransformationMatrixes: [pose],
      faceBlendshapes: [shapes({ eyeBlinkLeft: 0.06, eyeBlinkRight: 0.06, mouthSmileLeft: 0.03, mouthSmileRight: 0.03, ...scores })],
    };
    return engine.process(fromMediaPipe(result), now, 9 / 16);
  };
  const hold = (pose, scores, ms) => {
    let snapshot;
    for (let i = 0; i < Math.ceil(ms / 66); i += 1) snapshot = frame(pose, scores);
    return snapshot;
  };

  assert.equal(hold(identity(), {}, 800).action, 'blink');
  hold(identity(), {}, 500);
  hold(identity(), { eyeBlinkLeft: 0.6, eyeBlinkRight: 0.6 }, 200);
  hold(identity(), {}, 900);
  assert.equal(engine.getSnapshot().action, 'turn_left');
  hold(identity(), {}, 500);
  hold(turned(27), {}, 300);
  const end = hold(identity(), {}, 900); // past the short "done" pause
  assert.equal(end.status, 'completed');
  assert.deepEqual(engine.getSummary().steps.map((step) => step.action), ['blink', 'turn_left']);
});
