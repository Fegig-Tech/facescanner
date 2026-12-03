'use strict';

/**
 * The per-frame readings animation is built on: where the face is, how the
 * head is turned, and how far the action being asked for has got.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Sim } = require('./helpers.cjs');

const near = (actual, expected, tolerance = 0.02) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** A session with one fixed action, settled and ready for it. */
function asking(action, config = {}) {
  const sim = new Sim({ actions: [action], randomize: false, finalCapture: false, ...config });
  sim.settle();
  sim.hold({}, 700); // past the short wait before an action counts
  assert.equal(sim.snap.status, 'challenge');
  assert.equal(sim.snap.action, action);
  return sim;
}
const live = (sim) => sim.engine.getLive();

test('with nobody in view every reading is zero', () => {
  const sim = new Sim({});
  assert.deepEqual(live(sim), {
    face: false,
    offsetX: 0,
    offsetY: 0,
    size: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    eyesOpen: 0,
    smile: 0,
    actionProgress: 0,
  });
  sim.frame({});
  assert.equal(live(sim).face, true);
  sim.frame(null);
  assert.equal(live(sim).face, false, 'the reading does not linger once the face is gone');
  assert.equal(live(sim).size, 0);
});

test('position is reported relative to the oval, as it appears on screen', () => {
  const sim = new Sim({});
  sim.frame({});
  near(live(sim).offsetX, 0);
  near(live(sim).offsetY, 0);
  near(live(sim).size, 0.5);

  sim.frame({ cx: 0.35 });
  assert.ok(live(sim).offsetX < -0.2, 'left of centre is negative');
  sim.frame({ cx: 0.65 });
  assert.ok(live(sim).offsetX > 0.2, 'right of centre is positive');
  sim.frame({ cy: 0.35 });
  assert.ok(live(sim).offsetY < -0.2, 'above centre is negative');
  sim.frame({ cy: 0.65 });
  assert.ok(live(sim).offsetY > 0.2, 'below centre is positive');

  // The edge of the oval is 1: a face centred on the oval's side edge.
  sim.frame({ cx: 1 });
  near(live(sim).offsetX, 1);

  sim.frame({ width: 0.7 });
  near(live(sim).size, 0.7);
});

test('head angles, eyes and smile are passed through for the coach to copy', () => {
  const sim = new Sim({});
  sim.frame({ yaw: 14, pitch: -6, roll: 3, eyes: 0.8, smile: 0.4 });
  const reading = live(sim);
  assert.equal(reading.yaw, 14);
  assert.equal(reading.pitch, -6);
  assert.equal(reading.roll, 3);
  near(reading.eyesOpen, 0.8, 1e-9);
  near(reading.smile, 0.4, 1e-9);

  // A detector that does not classify: eyes count as open and the mouth as neutral.
  sim.frame({ eyes: undefined, smile: undefined });
  assert.equal(live(sim).eyesOpen, 1);
  assert.equal(live(sim).smile, 0);
});

test('turning: progress rises with the head, falls if it turns back, and never passes 1', () => {
  const sim = asking('turn_left');
  assert.equal(live(sim).actionProgress, 0);

  sim.frame({ yaw: 6 });
  const a = live(sim).actionProgress;
  sim.frame({ yaw: 12 });
  const b = live(sim).actionProgress;
  assert.ok(a > 0 && b > a, `${a} then ${b}`);
  near(b, 12 / 18, 0.02);

  sim.frame({ yaw: 4 });
  assert.ok(live(sim).actionProgress < a, 'turning back lets the ring retreat');

  sim.frame({ yaw: -10 });
  assert.equal(live(sim).actionProgress, 0, 'the wrong way is no progress');

  sim.frame({ yaw: 40 });
  assert.ok(live(sim).actionProgress <= 1);
});

test('once the step is passed the reading starts again from zero, so the ring never double counts', () => {
  const sim = asking('turn_left', { actions: ['turn_left', 'smile'] });
  sim.ramp('yaw', 0, 17, 300);
  assert.ok(live(sim).actionProgress > 0.8);
  const before = sim.snap.completedSteps;
  sim.frame({ yaw: 24 });
  assert.equal(sim.snap.completedSteps, before + 1);
  assert.equal(live(sim).actionProgress, 0);
  // Still turned while the next action is announced: nothing is credited to it.
  sim.hold({ yaw: 24 }, 300);
  assert.equal(live(sim).actionProgress, 0);
});

test('a pose that must be held for a photo fills most of the way on the turn and the rest while holding', () => {
  const sim = asking('turn_left', { captureActions: 'poses' });
  sim.ramp('yaw', 0, 17, 300);
  const turning = live(sim).actionProgress;
  assert.ok(turning > 0.6 && turning < 0.8, `turning ${turning}`);
  sim.frame({ yaw: 24 });
  const holding = live(sim).actionProgress;
  assert.ok(holding >= 0.8 && holding < 1, `holding ${holding}`);
  sim.frame({ yaw: 24 });
  sim.frame({ yaw: 24 });
  assert.ok(live(sim).actionProgress > holding, 'holding still keeps filling');
});

test('looking up and down report progress the same way', () => {
  const up = asking('look_up');
  up.frame({ pitch: 6 });
  near(live(up).actionProgress, 0.5, 0.03);
  const down = asking('look_down');
  down.frame({ pitch: -9 });
  near(live(down).actionProgress, 0.75, 0.03);
  down.frame({ pitch: 9 });
  assert.equal(live(down).actionProgress, 0);
});

test('blinking: closing the eyes fills part of the way, reopening completes it', () => {
  const sim = asking('blink');
  assert.equal(live(sim).actionProgress, 0);
  sim.frame({ eyes: 0.5 });
  const closing = live(sim).actionProgress;
  assert.ok(closing > 0 && closing < 0.6, `half closed ${closing}`);
  sim.frame({ eyes: 0.05 });
  near(live(sim).actionProgress, 0.6, 1e-9);
  sim.frame({ eyes: 0.4 });
  near(live(sim).actionProgress, 0.6, 1e-9);
  sim.frame({});
  assert.equal(sim.snap.completedSteps, 1);
});

test('smiling: progress grows with the smile', () => {
  const sim = asking('smile');
  sim.frame({ smile: 0.3 });
  const a = live(sim).actionProgress;
  sim.frame({ smile: 0.6 });
  const b = live(sim).actionProgress;
  assert.ok(a > 0 && b > a && b < 0.8, `${a} then ${b}`);
  sim.frame({ smile: 0.9 });
  near(live(sim).actionProgress, 0.9, 1e-9);
});

test('nodding: going down is the first half, coming back the second', () => {
  const sim = asking('nod');
  sim.frame({ pitch: -5 });
  near(live(sim).actionProgress, 0.25, 0.03);
  sim.frame({ pitch: -12 });
  near(live(sim).actionProgress, 0.5, 0.03);
  sim.frame({ pitch: -9 });
  assert.ok(live(sim).actionProgress > 0.5 && live(sim).actionProgress < 1);
  sim.frame({ pitch: -2 });
  assert.equal(sim.snap.completedSteps, 1);
});

test('progress is 0..1 for any reading a detector could produce', () => {
  for (const action of ['blink', 'smile', 'turn_left', 'turn_right', 'look_up', 'look_down', 'nod']) {
    const sim = asking(action);
    const odd = [-1e6, -90, -1, 0, 0.5, 1, 90, 1e6];
    for (const yaw of odd) {
      for (const value of odd) {
        sim.frame({ yaw: Math.max(-19, Math.min(19, yaw)), pitch: value, eyes: Math.abs(value) % 1, smile: Math.abs(yaw) % 1 });
        const progress = live(sim).actionProgress;
        assert.ok(progress >= 0 && progress <= 1, `${action}: ${progress}`);
        if (sim.snap.status !== 'challenge') break;
      }
      if (sim.snap.status !== 'challenge') break;
    }
  }
});

test('live readings never trigger a render: subscribers hear only about real changes', () => {
  const sim = asking('turn_left');
  let notified = 0;
  sim.engine.subscribe(() => (notified += 1));
  const snapshot = sim.snap;
  for (const yaw of [2, 5, 8, 11, 14, 11, 8]) sim.frame({ yaw });
  assert.equal(notified, 0, 'the head moved, the ring followed, and nothing asked React to render');
  assert.equal(sim.snap, snapshot, 'the snapshot object is the same one');
});

test('readings are reset with the session', () => {
  const sim = asking('turn_left');
  sim.frame({ yaw: 12 });
  assert.ok(live(sim).actionProgress > 0);
  sim.engine.reset();
  assert.equal(live(sim).face, false);
  assert.equal(live(sim).actionProgress, 0);
});

test('nothing is reported once the scan is over', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, finalCapture: false });
  sim.run();
  assert.equal(sim.snap.status, 'completed');
  sim.frame({ yaw: 12 });
  assert.equal(live(sim).actionProgress, 0);
});
