'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { COACH_REST, coachTarget, easeCoach, hintDirection, ringFill } = require('../packages/web/dist/web/FaceScanner.js');

const live = (over) => ({
  face: true,
  offsetX: 0,
  offsetY: 0,
  size: 0.5,
  yaw: 0,
  pitch: 0,
  roll: 0,
  eyesOpen: 1,
  smile: 0,
  actionProgress: 0,
  ...over,
});

test('importing the web scanner needs no document', () => {
  assert.equal(typeof require('../packages/web/dist/web/FaceScanner.js').mountFaceScanner, 'function');
});

test('the coach rests when nobody is in view', () => {
  assert.deepEqual(coachTarget(live({ face: false, yaw: 20 })), COACH_REST);
  assert.equal(COACH_REST.presence, 0);
});

test('the coach mirrors the user: their left is the left of the screen', () => {
  assert.ok(coachTarget(live({ yaw: 14 })).turn < 0);
  assert.equal(coachTarget(live({ yaw: 14 })).turn, -0.5);
  assert.equal(coachTarget(live({ yaw: -90 })).turn, 1);
  assert.ok(coachTarget(live({ pitch: 11 })).tilt < 0, 'looking up moves the features up');
  assert.equal(coachTarget(live({ pitch: -40 })).tilt, 1);
});

test('eyes close with eyesOpen and never vanish; a smile needs a real smile', () => {
  assert.equal(coachTarget(live({ eyesOpen: 0 })).eyes, 0.12);
  assert.equal(coachTarget(live({ eyesOpen: 1 })).eyes, 1);
  assert.equal(coachTarget(live({ smile: 0.2 })).mouth, 0);
  assert.equal(coachTarget(live({ smile: 0.8 })).mouth, 1);
  assert.equal(coachTarget(live({})).presence, 1);
});

test('the coach moves half of the remaining distance per frame and settles', () => {
  const target = coachTarget(live({ yaw: -28 }));
  let pose = { ...COACH_REST };
  pose = easeCoach(pose, target);
  assert.equal(pose.turn, 0.5);
  for (let i = 0; i < 20; i += 1) pose = easeCoach(pose, target);
  assert.ok(Math.abs(pose.turn - 1) < 0.01);
  const stuck = easeCoach({ ...target, turn: 0.999 }, target);
  assert.equal(stuck.turn, 0.999, 'a change too small to see is not applied');
});

test('the ring follows the head during a challenge only', () => {
  const base = { done: false, progress: 0.25, stepCount: 3, finalCapture: true, actionProgress: 0.5 };
  assert.equal(ringFill({ ...base, status: 'challenge' }), 0.25 + 0.5 / 4);
  assert.equal(ringFill({ ...base, status: 'searching' }), 0.25);
  assert.equal(ringFill({ ...base, status: 'challenge', finalCapture: false }), 0.25 + 0.5 / 3);
  assert.equal(ringFill({ ...base, status: 'challenge', progress: 0.9, actionProgress: 1 }), 1);
  assert.equal(ringFill({ ...base, status: 'challenge', stepCount: 0, finalCapture: false }), 0.25);
  assert.equal(ringFill({ ...base, status: 'challenge', done: true }), 1);
});

test('arrows point the way the head should go, as seen on screen', () => {
  assert.equal(hintDirection('turn_left'), 'left');
  assert.equal(hintDirection('turn_right'), 'right');
  assert.equal(hintDirection('look_up'), 'up');
  assert.equal(hintDirection('look_down'), 'down');
  assert.equal(hintDirection('nod'), 'down');
  assert.equal(hintDirection('blink'), null);
  assert.equal(hintDirection('smile'), null);
  assert.equal(hintDirection(null), null);
});
