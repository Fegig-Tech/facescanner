'use strict';

/**
 * Regression tests for defects found in review: ways the engine could be
 * weakened by its inputs, its configuration or its clock.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_THRESHOLDS, DEFAULT_TIMING, LivenessEngine, resolveConfig } = require('../packages/react-native/dist/core/index.js');
const { Sim, makeFace } = require('./helpers.cjs');

// ---------------------------------------------------------------------------
// Configuration cannot switch a check off by accident
// ---------------------------------------------------------------------------

test('a missing (undefined) threshold or timing keeps its default', () => {
  const config = resolveConfig({
    thresholds: { turnCenterYaw: undefined, smileNeutral: undefined, turnYaw: 22 },
    timing: { faceLostMs: undefined, stepCooldownMs: undefined, actionTimeoutMs: 5000 },
  });
  assert.equal(config.thresholds.turnCenterYaw, DEFAULT_THRESHOLDS.turnCenterYaw);
  assert.equal(config.thresholds.smileNeutral, DEFAULT_THRESHOLDS.smileNeutral);
  assert.equal(config.thresholds.turnYaw, 22);
  assert.equal(config.timing.faceLostMs, DEFAULT_TIMING.faceLostMs);
  assert.equal(config.timing.stepCooldownMs, DEFAULT_TIMING.stepCooldownMs);
  assert.equal(config.timing.actionTimeoutMs, 5000);
});

test('a head that is already turned still cannot pass when the centre threshold arrives as undefined', () => {
  // The value came from a remote config that did not have it.
  const sim = new Sim({ actions: ['turn_left'], randomize: false, finalCapture: false, thresholds: { turnCenterYaw: undefined } });
  sim.settle();
  sim.hold({ yaw: 28 }, 3000);
  assert.equal(sim.count('step_passed'), 0);
});

test('numbers that would disable a check are rejected, naming the field', () => {
  const bad = [
    [{ thresholds: { smileNeutral: Number.NaN } }, /thresholds\.smileNeutral/],
    [{ thresholds: { turnCenterYaw: Number.NaN } }, /thresholds\.turnCenterYaw/],
    [{ thresholds: { nodAmplitude: 0 } }, /thresholds\.nodAmplitude/],
    [{ thresholds: { nodReturn: 0 } }, /thresholds\.nodReturn/],
    [{ thresholds: { turnYaw: -5 } }, /thresholds\.turnYaw/],
    [{ thresholds: { eyeOpen: 1.5 } }, /thresholds\.eyeOpen/],
    [{ thresholds: { maxFaceJump: Number.POSITIVE_INFINITY } }, /thresholds\.maxFaceJump/],
    [{ thresholds: { minFaceWidth: '0.4' } }, /thresholds\.minFaceWidth/],
    [{ timing: { stepCooldownMs: Number.NaN } }, /timing\.stepCooldownMs/],
    [{ timing: { faceLostMs: 0 } }, /timing\.faceLostMs/],
    [{ timing: { maxFrameGapMs: Number.NaN } }, /timing\.maxFrameGapMs/],
    [{ timing: { actionTimeoutMs: 0 } }, /timing\.actionTimeoutMs/],
    [{ timing: { steadyMs: -1 } }, /timing\.steadyMs/],
    [{ maxTimeouts: Number.NaN }, /maxTimeouts/],
    [{ maxRestarts: -1 }, /maxRestarts/],
    [{ maxTimeouts: 1.5 }, /maxTimeouts/],
    [{ captureActions: 'some' }, /captureActions/],
  ];
  for (const [config, pattern] of bad) assert.throws(() => resolveConfig(config), pattern, JSON.stringify(config));
});

test('an empty action list is an error, not a scan with no actions', () => {
  assert.throws(() => resolveConfig({ actions: [] }), /actions is empty/);
  assert.throws(() => resolveConfig({ actions: [], randomize: false }), /actions is empty/);
  assert.throws(() => resolveConfig({ actions: 'blink' }), /must be an array/);
  // Asking for none on purpose is still possible, and explicit.
  assert.equal(resolveConfig({ actionCount: 0 }).actionCount, 0);
});

test('a fixed sequence cannot be combined with substitution', () => {
  assert.throws(() => resolveConfig({ randomize: false, substituteOnTimeout: true }), /substituteOnTimeout/);
  assert.equal(resolveConfig({ mode: 'liveness', randomize: false }).substituteOnTimeout, false);
  assert.equal(resolveConfig({ mode: 'liveness' }).substituteOnTimeout, true);
});

// ---------------------------------------------------------------------------
// Readings that are not readings
// ---------------------------------------------------------------------------

test('one odd low reading does not make a smiling still image "neutral, then smiling"', () => {
  const sim = new Sim({ actions: ['smile'], randomize: false, substituteOnTimeout: false, maxTimeouts: 0 });
  for (let i = 0; i < 400 && sim.snap.status !== 'failed' && sim.snap.status !== 'completed'; i += 1) {
    // 0.9 on every frame except one glitch every two seconds.
    sim.frame({ smile: i % 30 === 17 ? 0.3 : 0.9 });
  }
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.count('step_passed'), 0);
});

test('a smile has to follow a neutral face seen after it was asked for', () => {
  const sim = new Sim({ actions: ['blink', 'smile'], randomize: false, finalCapture: false });
  sim.settle();
  // Neutral early on, then smiling throughout the blink step and into the smile step.
  sim.hold({ smile: 0.95 }, 500);
  sim.hold({ smile: 0.95, eyes: 0.05 }, 200);
  sim.hold({ smile: 0.95 }, 1500);
  assert.equal(sim.snap.action, 'smile');
  assert.equal(sim.snap.guidance, 'relax_face');
  assert.equal(sim.count('step_passed'), 1, 'only the blink has passed');
  sim.hold({ smile: 0.05 }, 500);
  sim.hold({ smile: 0.95 }, 400);
  assert.equal(sim.count('step_passed'), 2);
});

test('a smile has to be held; a frame or two of it is not enough', () => {
  const sim = new Sim({ actions: ['smile'], randomize: false, finalCapture: false });
  sim.settle();
  sim.hold({}, 500);
  sim.frame({ smile: 0.95 }); // a single frame
  sim.hold({}, 300);
  assert.equal(sim.count('step_passed'), 0);
  sim.frame({ smile: 0.95 }); // two frames, a fifteenth of a second
  sim.frame({ smile: 0.95 });
  sim.hold({}, 300);
  assert.equal(sim.count('step_passed'), 0);
  sim.hold({ smile: 0.95 }, 300);
  assert.equal(sim.count('step_passed'), 1);
});

test('NaN, negative or out-of-range probabilities are treated as "not known", never as a reading', () => {
  for (const junk of [Number.NaN, -1, 2, Number.POSITIVE_INFINITY, '0.9', null]) {
    const smile = new Sim({ actions: ['smile'], randomize: false, finalCapture: false });
    smile.settle();
    smile.hold({}, 500);
    smile.hold({ smile: junk }, 1000);
    assert.equal(smile.count('step_passed'), 0, `smile ${String(junk)}`);

    const blink = new Sim({ actions: ['blink'], randomize: false, finalCapture: false });
    blink.settle();
    blink.hold({}, 500);
    blink.hold({ eyes: junk }, 400);
    blink.hold({}, 400);
    assert.equal(blink.count('step_passed'), 0, `eyes ${String(junk)}`);
  }
});

test('a non-numeric tracking id is ignored rather than compared', () => {
  const sim = new Sim({ mode: 'liveness' }, { trackingId: Number.NaN });
  sim.settle();
  sim.hold({}, 500);
  assert.equal(sim.count('restarted'), 0);
  assert.equal(sim.snap.status, 'challenge');
});

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

test('any clock works: small monotonic times, and a capture resolved without a time', () => {
  // The integrator feeds performance.now()-style times and calls resolveCapture(id, ok).
  const engine = new LivenessEngine({ mode: 'enroll', actions: ['turn_left', 'blink'], randomize: false });
  let now = 5000;
  const step = (overrides) => {
    now += 66;
    return engine.process([makeFace(overrides)], now);
  };
  const hold = (overrides, ms) => {
    for (let i = 0; i < Math.ceil(ms / 66); i += 1) step(overrides);
  };
  hold({}, 1500);
  for (let yaw = 0; yaw <= 27; yaw += 4) step({ yaw });
  hold({ yaw: 27 }, 600);
  assert.equal(engine.getSnapshot().status, 'capturing');
  assert.equal(engine.resolveCapture(engine.getPendingCapture().id, true), true);
  hold({}, 1500);
  assert.equal(engine.getSnapshot().action, 'blink', 'the flow moved on to the next action');
});

test('a clock that jumps backwards is treated as standing still, not as a reason to stall', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, finalCapture: false });
  sim.settle();
  const before = sim.snap;
  sim.now -= 60_000; // the device clock was set back a minute
  sim.hold({}, 500);
  assert.equal(sim.count('restarted'), 0);
  assert.equal(sim.snap, before);
  // Once time catches up, everything carries on.
  sim.now += 60_000;
  sim.perform('blink');
  sim.hold({}, 800);
  assert.equal(sim.snap.status, 'completed');
});

test('a frame with a nonsense timestamp is ignored', () => {
  const engine = new LivenessEngine({});
  const before = engine.getSnapshot();
  assert.equal(engine.process([makeFace({})], Number.NaN), before);
  assert.equal(engine.process([makeFace({})], Number.POSITIVE_INFINITY), before);
  assert.equal(engine.process([makeFace({})], 1000).guidance, 'hold_still');
});

test('getTimeRemaining works with or without a time', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  sim.settle();
  assert.equal(sim.engine.getTimeRemaining(), 10000, 'as of the last frame');
  assert.equal(sim.engine.getTimeRemaining(sim.now + 2500), 7500);
  assert.equal(sim.engine.getTimeRemaining(Number.NaN), 10000);
  assert.equal(sim.engine.getTimeRemaining(sim.now + 60_000), 0);
});

// ---------------------------------------------------------------------------
// Before anything has started
// ---------------------------------------------------------------------------

test('"steady for a moment" means one unbroken moment, not two frames either side of a pause', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  sim.frame({});
  sim.wait(60_000);
  sim.frame({});
  assert.equal(sim.snap.status, 'positioning', 'a minute of silence does not count as holding still');
  sim.hold({}, 700);
  assert.equal(sim.snap.status, 'challenge');
});

test('a slow device (a few frames a second) can still get started', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  for (let i = 0; i < 6 && sim.snap.status === 'positioning'; i += 1) {
    sim.wait(350); // about 2.5 frames a second
    sim.frame({});
  }
  assert.equal(sim.snap.status, 'challenge');
});

test('what was learned about one person is not carried over to another who steps in before the start', () => {
  const sim = new Sim({ actions: ['look_up'], randomize: false, finalCapture: false }, { trackingId: undefined });
  // First person, looking well down, for a moment.
  sim.hold({ pitch: -20, cx: 0.5 }, 300);
  // A different person appears elsewhere in the frame, then settles in the oval.
  sim.frame({ pitch: 0, cx: 0.1, width: 0.5 });
  sim.hold({ pitch: 0 }, 900);
  assert.equal(sim.snap.status, 'challenge');
  // Their own level gaze is the baseline: they still have to raise their head.
  sim.hold({ pitch: 0 }, 1500);
  assert.equal(sim.count('step_passed'), 0);
});

// ---------------------------------------------------------------------------
// Listeners
// ---------------------------------------------------------------------------

test('a listener that throws does not stop the others, and its error is not swallowed', () => {
  const engine = new LivenessEngine({});
  const seen = [];
  engine.on(() => {
    throw new Error('listener bug');
  });
  engine.on((event) => seen.push(event.type));
  assert.throws(() => engine.process([makeFace({})], 1000), /listener bug/);
  assert.deepEqual(seen, ['face_found']);
  // The engine itself is still in a consistent state.
  assert.equal(engine.getSnapshot().guidance, 'hold_still');
});

test('events from a run that a listener just reset are not delivered afterwards', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, substituteOnTimeout: false, maxTimeouts: 0 });
  const after = [];
  let resetDone = false;
  sim.engine.on((event) => {
    if (resetDone) after.push(event.type);
    if (event.type === 'step_timeout' && !resetDone) {
      resetDone = true;
      sim.engine.reset(sim.now);
    }
  });
  sim.settle();
  sim.hold({}, 10200);
  assert.ok(resetDone);
  assert.ok(!after.includes('failed'), `stale events delivered: ${after}`);
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.snap.failure, null);
});

// ---------------------------------------------------------------------------
// Lighting is a firm nudge, not a lock
// ---------------------------------------------------------------------------

test('after asking for better light for a while, the flow carries on in the light there is', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  for (let i = 0; i < 6; i += 1) sim.engine.setBrightness(0.05);
  sim.hold({}, 5500);
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.snap.guidance, 'too_dark');
  sim.hold({}, 1500);
  assert.equal(sim.snap.status, 'challenge', 'six seconds of asking is enough');
  // The same continuing darkness does not hold up the final photo a second time.
  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(sim.engine.getSummary().brightness, 0.05, 'and the result says how dark it was');
});

test('good light followed by bad light again gets the full warning again', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  const light = (level) => {
    for (let i = 0; i < 8; i += 1) sim.engine.setBrightness(level);
  };
  light(0.05);
  sim.hold({}, 7000);
  assert.equal(sim.snap.status, 'challenge');
  light(0.5);
  sim.perform('blink');
  sim.hold({}, 700);
  light(0.05);
  sim.hold({}, 1500);
  assert.equal(sim.snap.status, 'finalizing');
  assert.equal(sim.snap.guidance, 'too_dark');
});

test('lightPatienceMs: 0 waits for good light for as long as it takes', () => {
  const sim = new Sim({ timing: { lightPatienceMs: 0 } });
  for (let i = 0; i < 6; i += 1) sim.engine.setBrightness(0.05);
  sim.hold({}, 30_000);
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.snap.guidance, 'too_dark');
});
