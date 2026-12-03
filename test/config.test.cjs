'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ALL_ACTIONS,
  DEFAULT_THRESHOLDS,
  DEFAULT_TIMING,
  LivenessEngine,
  MODE_PRESETS,
  actionKind,
  buildSteps,
  createRng,
  defaultStrings,
  guidanceText,
  measure,
  placementIssue,
  resolveConfig,
  resolveStrings,
  stepCounterText,
} = require('../packages/react-native/dist/core/index.js');
const { makeFace, Sim } = require('./helpers.cjs');

test('each mode resolves to its preset', () => {
  const enroll = resolveConfig({ mode: 'enroll' });
  assert.deepEqual(enroll.actions, MODE_PRESETS.enroll.actions);
  assert.equal(enroll.actionCount, 5);
  assert.equal(enroll.captureActions, 'poses');
  assert.equal(enroll.substituteOnTimeout, false);
  assert.equal(enroll.finalCapture, true);

  const auth = resolveConfig({ mode: 'authenticate' });
  assert.deepEqual(auth.actions, ['blink', 'smile'], 'a quick check always asks for an expression');
  assert.equal(auth.actionCount, 1);
  assert.equal(auth.captureActions, 'none');
  assert.equal(auth.substituteOnTimeout, true);

  const live = resolveConfig();
  assert.equal(live.mode, 'liveness');
  assert.equal(live.actionCount, 3);
  assert.deepEqual(live.thresholds, DEFAULT_THRESHOLDS);
  assert.deepEqual(live.timing, DEFAULT_TIMING);
});

test('overrides are merged over the preset, not replacing unrelated defaults', () => {
  const config = resolveConfig({
    mode: 'enroll',
    captureActions: 'all',
    thresholds: { turnYaw: 25 },
    timing: { actionTimeoutMs: 5000 },
  });
  assert.equal(config.captureActions, 'all');
  assert.equal(config.thresholds.turnYaw, 25);
  assert.equal(config.thresholds.smile, DEFAULT_THRESHOLDS.smile);
  assert.equal(config.timing.actionTimeoutMs, 5000);
  assert.equal(config.timing.steadyMs, DEFAULT_TIMING.steadyMs);
});

test('custom actions default to asking for all of them', () => {
  assert.equal(resolveConfig({ actions: ['blink', 'nod'] }).actionCount, 2);
  assert.equal(resolveConfig({ actions: ['blink', 'nod'], actionCount: 1 }).actionCount, 1);
  // Asking for more than there is would silently run fewer checks than intended.
  assert.throws(() => resolveConfig({ actions: ['blink', 'nod'], actionCount: 9 }), /only 2 different/);
  assert.throws(() => resolveConfig({ actions: ['blink', 'blink', 'blink'], actionCount: 3 }), /only 1 different/);
  assert.throws(() => resolveConfig({ mode: 'authenticate', actionCount: 3 }), /only 2 different/);
});

test('a random pool is de-duplicated; a fixed sequence is kept exactly', () => {
  assert.deepEqual(resolveConfig({ actions: ['blink', 'blink', 'nod'] }).actions, ['blink', 'nod']);
  const fixed = resolveConfig({ actions: ['blink', 'nod', 'blink'], randomize: false });
  assert.deepEqual(fixed.actions, ['blink', 'nod', 'blink']);
  assert.deepEqual(buildSteps(fixed, createRng(1)), ['blink', 'nod', 'blink']);
});

test('invalid configuration is rejected with a clear error', () => {
  assert.throws(() => resolveConfig({ mode: 'login' }), /unknown mode/);
  assert.throws(() => resolveConfig({ actions: ['wink'] }), /unknown action/);
  assert.throws(() => resolveConfig({ actionCount: -1 }), /actionCount/);
  assert.throws(() => resolveConfig({ actionCount: 1.5 }), /actionCount/);
  assert.throws(() => resolveConfig({ thresholds: { minFaceWidth: 0.8, maxFaceWidth: 0.5 } }), /minFaceWidth/);
  assert.throws(() => resolveConfig({ thresholds: { centerTolerance: 0 } }), /centerTolerance/);
  assert.throws(() => resolveConfig({ thresholds: { eyeClosed: 0.7 } }), /eyeClosed/);
  assert.throws(() => resolveConfig({ thresholds: { smileNeutral: 0.9 } }), /smileNeutral/);
  assert.throws(() => resolveConfig({ thresholds: { turnCenterYaw: 30 } }), /turnCenterYaw/);
  assert.throws(() => resolveConfig({ thresholds: { lookCenterPitch: 30 } }), /lookCenterPitch/);
  assert.throws(() => new LivenessEngine({ mode: 'nope' }), /unknown mode/);
});

test('the same seed gives the same sequence; sequences vary across seeds', () => {
  const sequenceFor = (seed) => new LivenessEngine({ mode: 'liveness', seed }).sequence.join(',');
  assert.equal(sequenceFor('abc'), sequenceFor('abc'));
  assert.equal(sequenceFor(42), sequenceFor(42));
  const distinct = new Set();
  for (let seed = 0; seed < 40; seed += 1) distinct.add(sequenceFor(seed));
  assert.ok(distinct.size > 10, `only ${distinct.size} distinct sequences in 40 seeds`);
});

test('unseeded engines do not all produce the same order', () => {
  const distinct = new Set();
  for (let i = 0; i < 30; i += 1) distinct.add(new LivenessEngine({ mode: 'enroll' }).sequence.join(','));
  assert.ok(distinct.size > 3);
});

test('two or more actions always mix an expression with a head movement', () => {
  for (let seed = 0; seed < 200; seed += 1) {
    for (const count of [2, 3, 4]) {
      const steps = buildSteps(resolveConfig({ mode: 'liveness', actionCount: count, seed }), createRng(seed));
      assert.equal(steps.length, count);
      assert.equal(new Set(steps).size, count, 'no repeats');
      assert.ok(steps.some((a) => actionKind(a) === 'expression'), `seed ${seed}: ${steps}`);
      assert.ok(steps.some((a) => actionKind(a) !== 'expression'), `seed ${seed}: ${steps}`);
    }
  }
});

test('a pool with only one kind is used as it is', () => {
  const steps = buildSteps(resolveConfig({ actions: ['turn_left', 'turn_right', 'nod'], actionCount: 2, seed: 1 }), createRng(1));
  assert.equal(steps.length, 2);
  assert.ok(steps.every((a) => actionKind(a) !== 'expression'));
});

test('every action over many seeds is reachable in a single-action challenge', () => {
  const seen = new Set();
  for (let seed = 0; seed < 100; seed += 1) {
    seen.add(new LivenessEngine({ mode: 'authenticate', seed }).sequence[0]);
  }
  assert.deepEqual([...seen].sort(), [...MODE_PRESETS.authenticate.actions].sort());
});

test('actionKind classifies every action', () => {
  const kinds = Object.fromEntries(ALL_ACTIONS.map((a) => [a, actionKind(a)]));
  assert.deepEqual(kinds, {
    blink: 'expression',
    smile: 'expression',
    turn_left: 'pose',
    turn_right: 'pose',
    look_up: 'pose',
    look_down: 'pose',
    nod: 'motion',
  });
});

test('measure converts frame coordinates to preview coordinates', () => {
  const centred = measure(makeFace({ width: 0.5 }), 4 / 3);
  assert.ok(Math.abs(centred.width - 0.5) < 1e-9);
  assert.ok(centred.offset < 1e-9);

  // 10% of the frame height below centre in a 3:4 frame is 13.3% of the preview width.
  const low = measure(makeFace({ cy: 0.6 }), 4 / 3);
  assert.ok(Math.abs(low.offset - 0.1 * (4 / 3)) < 1e-9);

  // Landscape 4:3: the preview side is the frame height (0.75 of its width).
  const wide = measure(makeFace({ width: 0.3, cx: 0.65 }), 3 / 4);
  assert.ok(Math.abs(wide.width - 0.4) < 1e-9);
  assert.ok(Math.abs(wide.offset - 0.2) < 1e-9);

  // A nonsense aspect falls back to the default instead of producing NaN.
  assert.ok(Number.isFinite(measure(makeFace({}), Number.NaN).offset));
  assert.ok(Number.isFinite(measure(makeFace({}), 0).width));
});

test('placementIssue checks centre first, then distance, with optional slack', () => {
  const t = DEFAULT_THRESHOLDS;
  assert.equal(placementIssue({ width: 0.5, offset: 0, cx: 0.5, cy: 0.5 }, t), null);
  assert.equal(placementIssue({ width: 0.1, offset: 0.5, cx: 0, cy: 0 }, t), 'center_face');
  assert.equal(placementIssue({ width: t.minFaceWidth - 0.01, offset: 0, cx: 0.5, cy: 0.5 }, t), 'move_closer');
  assert.equal(placementIssue({ width: t.maxFaceWidth + 0.01, offset: 0, cx: 0.5, cy: 0.5 }, t), 'move_back');
  // With slack the same slightly-off framing is accepted.
  const nearly = { width: t.minFaceWidth - 0.01, offset: t.centerTolerance + 0.03, cx: 0.5, cy: 0.5 };
  assert.equal(placementIssue(nearly, t), 'center_face');
  assert.equal(placementIssue(nearly, t, 1.3), null);
});

test('the oval is taller than wide, so up/down distance counts against its height', () => {
  assert.equal(resolveConfig().previewAspect, 1.3);
  assert.equal(resolveConfig({ previewAspect: 1 }).previewAspect, 1);
  assert.throws(() => resolveConfig({ previewAspect: 0 }), /previewAspect/);
  assert.throws(() => resolveConfig({ previewAspect: Number.NaN }), /previewAspect/);

  // The same face, 10% of the frame height below centre, in a 3:4 phone frame.
  const low = makeFace({ cy: 0.6 });
  const inCircle = measure(low, 4 / 3, 1);
  const inOval = measure(low, 4 / 3, 1.3);
  assert.ok(Math.abs(inCircle.offset - 0.1 * (4 / 3)) < 1e-9);
  assert.ok(Math.abs(inOval.offset - (0.1 * (4 / 3)) / 1.3) < 1e-9);
  assert.ok(inOval.offset < inCircle.offset, 'a taller frame leaves more room up and down');
  assert.equal(inOval.width, inCircle.width, 'a phone frame fills the oval width either way');

  // Sideways distance is unchanged by the oval's height.
  assert.ok(Math.abs(measure(makeFace({ cx: 0.6 }), 4 / 3, 1.3).offset - 0.1) < 1e-9);

  // A 16:9 webcam fills the oval's height, so the oval shows only the middle of its width.
  const webcam = measure(makeFace({ width: 0.25, cx: 0.55 }), 9 / 16, 1.3);
  const shown = 9 / 16 / 1.3;
  assert.ok(Math.abs(webcam.width - 0.25 / shown) < 1e-9);
  assert.ok(Math.abs(webcam.offset - 0.05 / shown) < 1e-9);
});

test('brightness limits are validated', () => {
  assert.equal(DEFAULT_THRESHOLDS.minBrightness, 0.18);
  assert.equal(DEFAULT_THRESHOLDS.maxBrightness, 0.92);
  assert.throws(() => resolveConfig({ thresholds: { minBrightness: 0.95 } }), /minBrightness/);
});

test('strings: defaults cover every state, and overrides merge deeply', () => {
  for (const action of ALL_ACTIONS) assert.ok(defaultStrings.actions[action], action);

  const strings = resolveStrings({ actions: { blink: 'Cligne des yeux' }, retry: 'Réessayer' });
  assert.equal(strings.actions.blink, 'Cligne des yeux');
  assert.equal(strings.actions.smile, defaultStrings.actions.smile);
  assert.equal(strings.retry, 'Réessayer');
  assert.equal(strings.guidance.no_face, defaultStrings.guidance.no_face);
  assert.equal(resolveStrings(), defaultStrings);
});

test('guidanceText picks the action or failure wording when relevant', () => {
  const base = {
    status: 'challenge',
    action: 'turn_left',
    stepIndex: 0,
    stepCount: 1,
    completedSteps: 0,
    progress: 0,
    faceDetected: true,
    faceAligned: true,
    failure: null,
  };
  assert.equal(guidanceText({ ...base, guidance: 'perform_action' }), defaultStrings.actions.turn_left);
  assert.equal(guidanceText({ ...base, guidance: 'hold_pose' }), defaultStrings.guidance.hold_pose);
  assert.equal(
    guidanceText({ ...base, status: 'failed', guidance: 'failed', failure: 'timeout' }),
    defaultStrings.failures.timeout,
  );
  assert.equal(guidanceText({ ...base, guidance: 'failed' }), defaultStrings.guidance.failed);
  assert.equal(stepCounterText(2, 5), 'Step 2 of 5');
  assert.equal(stepCounterText(1, 3, resolveStrings({ stepCounter: '{current}/{total}' })), '1/3');
});

// ---------------------------------------------------------------------------
// sequence: exactly these poses, in this order
// ---------------------------------------------------------------------------

test('sequence runs exactly the listed actions in the listed order, every time', () => {
  const sequence = ['smile', 'turn_left', 'turn_right', 'look_up', 'look_down', 'blink'];
  for (let seed = 1; seed <= 20; seed += 1) {
    const sim = new Sim({ mode: 'enroll', sequence, seed });
    sim.run();
    assert.deepEqual(sim.events.find((event) => event.type === 'started').steps, sequence);
    assert.deepEqual(sim.events.filter((event) => event.type === 'step_passed').map((event) => event.action), sequence);
  }
});

test('sequence keeps the mode\'s other behaviour: enroll still photographs each pose and the frontal face', () => {
  const sim = new Sim({ mode: 'enroll', sequence: ['turn_left', 'smile', 'look_up'] });
  sim.run();
  assert.equal(sim.snap.status, 'completed');
  assert.deepEqual(
    sim.captures.map((request) => [request.kind, request.action]),
    [
      ['action', 'turn_left'],
      ['action', 'look_up'],
      ['final', null],
    ],
  );
});

test('sequence may repeat an action and is never altered on the device', () => {
  const sim = new Sim({ sequence: ['blink', 'smile', 'blink'] });
  sim.settle();
  // Let the first action time out twice: a fixed sequence asks again instead of swapping it.
  sim.hold({}, 10_500);
  assert.equal(sim.count('step_substituted'), 0);
  assert.equal(sim.snap.action, 'blink');
  sim.run();
  assert.deepEqual(sim.events.filter((event) => event.type === 'step_passed').map((event) => event.action), ['blink', 'smile', 'blink']);
});

test('sequence is the same as actions with randomize: false', () => {
  const a = resolveConfig({ mode: 'authenticate', sequence: ['turn_left', 'blink'] });
  const b = resolveConfig({ mode: 'authenticate', actions: ['turn_left', 'blink'], randomize: false });
  assert.deepEqual(a, b);
  assert.equal(a.randomize, false);
  assert.equal(a.actionCount, 2);
  assert.equal(a.substituteOnTimeout, false);
  // Saying randomize: false as well is redundant, not an error.
  assert.deepEqual(resolveConfig({ sequence: ['blink'], randomize: false }).actions, ['blink']);
});

test('sequence refuses combinations that would contradict it, naming the option', () => {
  assert.throws(() => resolveConfig({ sequence: ['blink'], actions: ['smile'] }), /sequence cannot be combined with actions/);
  assert.throws(() => resolveConfig({ sequence: ['blink'], actionCount: 1 }), /sequence cannot be combined with actionCount/);
  assert.throws(() => resolveConfig({ sequence: ['blink'], randomize: true }), /sequence cannot be combined with randomize/);
  assert.throws(() => resolveConfig({ sequence: ['blink'], substituteOnTimeout: true }), /sequence cannot be combined with substituteOnTimeout/);
  assert.throws(() => resolveConfig({ sequence: [] }), /sequence is empty/);
  assert.throws(() => resolveConfig({ sequence: 'blink' }), /sequence must be an array/);
  assert.throws(() => resolveConfig({ sequence: ['blink', 'wink'] }), /unknown action "wink"/);
});
