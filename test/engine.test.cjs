'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LivenessEngine, SDK_VERSION } = require('../packages/react-native/dist/core/index.js');
const { Sim, makeFace } = require('./helpers.cjs');

const ALL = ['blink', 'smile', 'turn_left', 'turn_right', 'look_up', 'look_down', 'nod'];

// ---------------------------------------------------------------------------
// The three flows
// ---------------------------------------------------------------------------

test('liveness: a cooperative person completes three random actions and a final photo', () => {
  const sim = new Sim({ mode: 'liveness', seed: 'a' });
  const end = sim.run();

  assert.equal(end.status, 'completed');
  assert.equal(end.progress, 1);
  assert.equal(end.completedSteps, 3);
  assert.equal(end.failure, null);

  const summary = sim.engine.getSummary();
  assert.equal(summary.mode, 'liveness');
  assert.equal(summary.steps.length, 3);
  assert.equal(summary.timeouts, 0);
  assert.equal(summary.restarts, 0);
  assert.equal(summary.score, 1);
  assert.equal(summary.sdkVersion, SDK_VERSION);
  assert.equal(summary.durationMs, summary.completedAt - summary.startedAt);
  assert.deepEqual(summary.steps.map((s) => s.action), sim.events.find((e) => e.type === 'started').steps);

  // Only the final photo is requested in this mode.
  assert.deepEqual(sim.captures.map((c) => c.kind), ['final']);
  assert.equal(sim.types().at(-1), 'completed');
});

test('enroll: every pose is captured while it is held, then a frontal photo', () => {
  const sim = new Sim({ mode: 'enroll', seed: 7 });
  const end = sim.run();

  assert.equal(end.status, 'completed');
  assert.equal(end.completedSteps, 5);
  const summary = sim.engine.getSummary();
  assert.deepEqual(
    summary.steps.map((s) => s.action).sort(),
    ['blink', 'look_up', 'smile', 'turn_left', 'turn_right'],
  );

  const actionCaptures = sim.captures.filter((c) => c.kind === 'action').map((c) => c.action).sort();
  assert.deepEqual(actionCaptures, ['look_up', 'turn_left', 'turn_right']);
  assert.equal(sim.captures.at(-1).kind, 'final');

  for (const step of summary.steps) {
    const isPose = ['turn_left', 'turn_right', 'look_up'].includes(step.action);
    assert.equal(step.captured, isPose, `${step.action} captured flag`);
  }
});

test('authenticate: one action and a frontal photo, in a few seconds', () => {
  const sim = new Sim({ mode: 'authenticate', seed: 'quick' });
  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(end.stepCount, 1);
  assert.ok(sim.engine.getSummary().durationMs < 6000, `took ${sim.engine.getSummary().durationMs}ms`);
});

test('every action can be passed by a cooperative person', () => {
  for (const action of ALL) {
    const sim = new Sim({ actions: [action], randomize: false, finalCapture: false });
    const end = sim.run();
    assert.equal(end.status, 'completed', `${action} should pass`);
    assert.equal(sim.engine.getSummary().steps[0].action, action);
  }
});

test('actionCount 0 is a plain scan: framing, then the photo', () => {
  const sim = new Sim({ mode: 'authenticate', actionCount: 0 });
  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(end.stepCount, 0);
  assert.deepEqual(sim.captures.map((c) => c.kind), ['final']);
  assert.ok(!sim.types().includes('step_started'));
});

test('finalCapture false completes straight after the last action', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, finalCapture: false });
  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(sim.captures.length, 0);
});

// ---------------------------------------------------------------------------
// Things that must NOT pass
// ---------------------------------------------------------------------------

function staticAttack(action, pose) {
  // A still image: identical readings on every frame.
  const sim = new Sim({ actions: [action], randomize: false, substituteOnTimeout: false, maxTimeouts: 0 });
  // Let it get as far as it can with the frozen face.
  for (let i = 0; i < 400 && sim.snap.status !== 'failed' && sim.snap.status !== 'completed'; i += 1) {
    sim.frame(pose);
  }
  return sim;
}

test('a still image with closed eyes does not pass "blink"', () => {
  // Start neutral so positioning succeeds, then freeze on closed eyes.
  const sim = new Sim({ actions: ['blink'], randomize: false, substituteOnTimeout: false, maxTimeouts: 0 });
  sim.settle();
  assert.equal(sim.snap.status, 'challenge');
  for (let i = 0; i < 400 && sim.snap.status === 'challenge'; i += 1) sim.frame({ eyes: 0.02 });
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.snap.failure, 'timeout');
  assert.equal(sim.count('step_passed'), 0);
});

test('a still image of a smiling face does not pass "smile"', () => {
  const sim = staticAttack('smile', { smile: 0.97 });
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.count('step_passed'), 0);
});

test('"smile" tells a user who is already smiling to relax first, then passes on a real change', () => {
  const sim = new Sim({ actions: ['smile'], randomize: false, finalCapture: false });
  for (let i = 0; i < 40; i += 1) sim.frame({ smile: 0.95 });
  assert.equal(sim.snap.status, 'challenge');
  assert.equal(sim.snap.guidance, 'relax_face');
  sim.hold({ smile: 0.1 }, 300);
  sim.hold({ smile: 0.95 }, 300);
  assert.equal(sim.count('step_passed'), 1);
});

test('a head that is already turned does not pass a turn; it must start from the centre', () => {
  const sim = new Sim({ actions: ['turn_left'], randomize: false, finalCapture: false });
  sim.settle();
  for (let i = 0; i < 30; i += 1) sim.frame({ yaw: 30 });
  assert.equal(sim.count('step_passed'), 0);
  assert.equal(sim.snap.guidance, 'look_straight');
  // Coming back to the centre and turning again is a real movement.
  sim.hold({ yaw: 0 }, 200);
  sim.ramp('yaw', 0, 28, 300);
  assert.equal(sim.count('step_passed'), 1);
});

test('one frame of closed eyes with no open frame before or after is not a blink', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, finalCapture: false });
  sim.settle();
  sim.hold({ eyes: 0.02 }, 1500); // eyes shut from the moment the action starts
  assert.equal(sim.count('step_passed'), 0);
  sim.hold({}, 200); // opening once is still not a full blink
  assert.equal(sim.count('step_passed'), 0);
  sim.hold({ eyes: 0.02 }, 150);
  sim.hold({}, 150);
  assert.equal(sim.count('step_passed'), 1);
});

test('eye readings taken while the head is turned away are ignored', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, finalCapture: false });
  sim.settle();
  sim.hold({}, 500);
  // Classification is unreliable at this angle (iOS reports 0 there): must not count as closed.
  sim.hold({ yaw: 30, eyes: 0 }, 300);
  sim.hold({}, 300);
  assert.equal(sim.count('step_passed'), 0);
});

test('turning the wrong way gives a hint and does not pass', () => {
  const sim = new Sim({ actions: ['turn_left'], randomize: false, finalCapture: false });
  sim.settle();
  sim.hold({}, 500);
  sim.ramp('yaw', 0, -28, 300);
  assert.equal(sim.snap.guidance, 'turn_other_way');
  assert.equal(sim.count('step_passed'), 0);
});

test('a nod needs the head to come back; a one-way tilt is not enough', () => {
  const sim = new Sim({ actions: ['nod'], randomize: false, finalCapture: false });
  sim.settle();
  sim.hold({}, 500);
  sim.ramp('pitch', 0, -16, 250);
  sim.hold({ pitch: -16 }, 500);
  assert.equal(sim.count('step_passed'), 0);
  sim.ramp('pitch', -16, -4, 250);
  assert.equal(sim.count('step_passed'), 1);
});

// ---------------------------------------------------------------------------
// Framing guidance
// ---------------------------------------------------------------------------

test('framing guidance names the actual problem', () => {
  const cases = [
    [null, 'no_face'],
    [{ width: 0.2 }, 'move_closer'],
    [{ width: 0.85 }, 'move_back'],
    [{ cx: 0.8 }, 'center_face'],
    [{ cy: 0.75 }, 'center_face'],
    [{ yaw: 25 }, 'look_straight'],
    [{}, 'hold_still'],
  ];
  for (const [pose, expected] of cases) {
    const sim = new Sim({});
    const snapshot = sim.frame(pose);
    assert.equal(snapshot.guidance, expected, JSON.stringify(pose));
    assert.equal(snapshot.status, 'positioning');
  }
});

test('a second person in view blocks the flow; a small face in the background does not', () => {
  const sim = new Sim({});
  let snapshot = sim.frame([makeFace({}), makeFace({ cx: 0.2, width: 0.4, trackingId: 2 })]);
  assert.equal(snapshot.guidance, 'multiple_faces');

  snapshot = sim.frame([makeFace({}), makeFace({ cx: 0.1, width: 0.16, trackingId: 3 })]);
  assert.equal(snapshot.guidance, 'hold_still');
});

test('the largest face is the one that is followed', () => {
  const sim = new Sim({});
  const snapshot = sim.frame([makeFace({ cx: 0.1, width: 0.16, trackingId: 9 }), makeFace({})]);
  assert.equal(snapshot.guidance, 'hold_still');
});

test('alignment has hysteresis so guidance does not flicker at the edge', () => {
  const sim = new Sim({});
  // Just outside the tolerance (0.16) from a cold start: not aligned.
  assert.equal(sim.frame({ cx: 0.5 + 0.2 }).guidance, 'center_face');
  // Aligned first, then drifting to the same spot: still fine.
  sim.frame({});
  assert.equal(sim.frame({ cx: 0.5 + 0.2 }).guidance, 'hold_still');
  // Well outside: flagged again.
  assert.equal(sim.frame({ cx: 0.5 + 0.3 }).guidance, 'center_face');
});

test('the face must stay framed for the steady period before the first action', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  sim.hold({}, 400);
  assert.equal(sim.snap.status, 'positioning');
  sim.frame({ cx: 0.9 }); // moved away: the clock starts again
  sim.hold({}, 400);
  assert.equal(sim.snap.status, 'positioning');
  sim.hold({}, 300);
  assert.equal(sim.snap.status, 'challenge');
});

test('look up / look down are measured from the pitch the user naturally holds', () => {
  // Phone held low: the face reads 14 degrees "up" while simply looking at the screen.
  const sim = new Sim({ actions: ['look_up'], randomize: false, finalCapture: false }, { pitch: 14 });
  const end = sim.run();
  assert.equal(end.status, 'completed');

  // The same absolute reading without any movement must not pass.
  const still = new Sim({ actions: ['look_up'], randomize: false, finalCapture: false }, { pitch: 14 });
  still.settle();
  still.hold({}, 3000);
  assert.equal(still.count('step_passed'), 0);
});

// ---------------------------------------------------------------------------
// Lighting
// ---------------------------------------------------------------------------

/** Feed the same brightness a few times: readings are smoothed. */
function light(sim, level, times = 6) {
  for (let i = 0; i < times; i += 1) sim.engine.setBrightness(level);
}

test('a scene that is too dark does not start, and says so', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  light(sim, 0.05);
  sim.hold({}, 2000);
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.snap.guidance, 'too_dark');
  assert.equal(sim.snap.faceAligned, true, 'framing is fine; only the light is wrong');

  light(sim, 0.5);
  sim.settle();
  assert.equal(sim.snap.status, 'challenge');
});

test('a washed-out scene does not start either', () => {
  const sim = new Sim({});
  light(sim, 0.99);
  sim.hold({}, 1500);
  assert.equal(sim.snap.guidance, 'too_bright');
  assert.equal(sim.snap.status, 'positioning');
});

test('in the dark, "no face" is explained as too dark', () => {
  const sim = new Sim({});
  assert.equal(sim.frame(null).guidance, 'no_face');
  light(sim, 0.03);
  sim.hold(null, 600);
  assert.equal(sim.snap.guidance, 'too_dark');
  // Too much light does not hide a face, so that case keeps the plain message.
  light(sim, 0.99, 12);
  sim.hold(null, 600);
  assert.equal(sim.snap.guidance, 'no_face');
});

test('framing problems are reported before lighting', () => {
  const sim = new Sim({});
  light(sim, 0.05);
  assert.equal(sim.frame({ width: 0.2 }).guidance, 'move_closer');
  assert.equal(sim.frame({ cx: 0.9 }).guidance, 'center_face');
});

test('the light message does not flicker around the limit', () => {
  const sim = new Sim({});
  light(sim, 0.17); // just under the 0.18 limit
  assert.equal(sim.frame({}).guidance, 'too_dark');
  light(sim, 0.19); // back over the limit, but not by the margin
  assert.equal(sim.frame({}).guidance, 'too_dark');
  light(sim, 0.24);
  assert.equal(sim.frame({}).guidance, 'hold_still');
  light(sim, 0.19); // drifting down again, still above the limit
  assert.equal(sim.frame({}).guidance, 'hold_still');
});

test('one odd brightness sample does not interrupt the flow', () => {
  const sim = new Sim({});
  light(sim, 0.5);
  sim.engine.setBrightness(0.02); // a single dark frame, e.g. a hand passing the lens
  assert.equal(sim.frame({}).guidance, 'hold_still');
});

test('light is checked for the final photo but does not abort an action already under way', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  light(sim, 0.5);
  sim.settle();
  light(sim, 0.03);
  sim.perform('blink');
  assert.equal(sim.count('step_passed'), 1, 'the action still completes');

  sim.hold({}, 2500);
  assert.equal(sim.snap.status, 'finalizing');
  assert.equal(sim.snap.guidance, 'too_dark');
  light(sim, 0.5);
  sim.hold({}, 700);
  assert.equal(sim.snap.status, 'capturing');
});

test('brightness is optional: unknown never blocks, and the summary reports what was measured', () => {
  const unknown = new Sim({ actions: ['blink'], randomize: false });
  unknown.run();
  assert.equal(unknown.engine.getSummary().brightness, null);

  const measured = new Sim({ actions: ['blink'], randomize: false });
  light(measured, 0.42, 12);
  measured.run();
  assert.equal(measured.engine.getSummary().brightness, 0.42);

  // A platform that stops being able to measure clears a previous problem.
  const cleared = new Sim({});
  light(cleared, 0.02);
  assert.equal(cleared.frame({}).guidance, 'too_dark');
  cleared.engine.setBrightness(null);
  assert.equal(cleared.frame({}).guidance, 'hold_still');
  cleared.engine.setBrightness(Number.NaN);
  assert.equal(cleared.frame({}).guidance, 'hold_still');
});

test('a landscape (webcam) frame is measured against the part of it the oval shows', () => {
  const sim = new Sim({});
  // 16:9 landscape: aspect = 9/16. The oval shows the middle 43% of its width, so a face
  // 0.25 of the frame width is 0.58 of the oval.
  const face = makeFace({ width: 0.25, height: 0.44 });
  sim.now += 66;
  let snapshot = sim.engine.process([face], sim.now, 9 / 16);
  assert.equal(snapshot.guidance, 'hold_still');
  // The same face in a portrait frame would be too far away.
  const portrait = new Sim({});
  portrait.now += 66;
  snapshot = portrait.engine.process([face], portrait.now, 4 / 3);
  assert.equal(snapshot.guidance, 'move_closer');
});

// ---------------------------------------------------------------------------
// People the detector reads differently
// ---------------------------------------------------------------------------

test('someone whose open eyes read low can still pass "blink"', () => {
  // Glasses or narrower eyes: open eyes read 0.5, below the default "open" cut-off of 0.6.
  const sim = new Sim({ actions: ['blink'], randomize: false, finalCapture: false }, { eyes: 0.5, closedEyes: 0.1 });
  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(sim.engine.getSummary().timeouts, 0);
});

test('the final photo is not blocked for someone whose open eyes read very low', () => {
  const sim = new Sim({ mode: 'authenticate', actions: ['turn_left'], randomize: false }, { eyes: 0.3 });
  assert.equal(sim.run().status, 'completed');
});

test('missing eye and smile readings never block framing or the final photo', () => {
  const sim = new Sim({ actions: ['turn_right'], randomize: false }, { eyes: undefined, smile: undefined });
  assert.equal(sim.run().status, 'completed');
});

test('the final photo waits for open eyes and a frontal pose', () => {
  const sim = new Sim({ actionCount: 0 });
  sim.settle();
  assert.equal(sim.snap.status, 'finalizing');
  sim.hold({ eyes: 0.05 }, 1000);
  assert.equal(sim.snap.status, 'finalizing');
  assert.equal(sim.snap.guidance, 'look_straight');
  sim.hold({ yaw: 20 }, 1000);
  assert.equal(sim.snap.status, 'finalizing');
  sim.hold({ roll: 30 }, 1000);
  assert.equal(sim.snap.status, 'finalizing');
  sim.hold({}, 600);
  assert.equal(sim.snap.status, 'capturing');
  assert.equal(sim.snap.guidance, 'capturing');
});

// ---------------------------------------------------------------------------
// Timeouts and substitution
// ---------------------------------------------------------------------------

test('an action that times out is swapped for another of the same kind', () => {
  const sim = new Sim({ mode: 'liveness', actions: ['smile', 'blink', 'turn_left', 'nod'], actionCount: 1, seed: 3 });
  sim.settle();
  const first = sim.snap.action;
  sim.hold({}, 10200); // the user does nothing

  const timeout = sim.events.find((e) => e.type === 'step_timeout');
  assert.equal(timeout.action, first);
  const swap = sim.events.find((e) => e.type === 'step_substituted');
  assert.equal(swap.from, first);
  assert.notEqual(swap.to, first);
  const expression = (action) => action === 'blink' || action === 'smile';
  assert.equal(expression(swap.to), expression(first), 'an expression is only ever swapped for an expression');
  assert.equal(sim.snap.action, swap.to);
  assert.equal(sim.snap.status, 'challenge');

  const end = sim.run();
  assert.equal(end.status, 'completed');
  const summary = sim.engine.getSummary();
  assert.equal(summary.timeouts, 1);
  assert.equal(summary.substitutions, 1);
  assert.equal(summary.steps[0].timeouts, 1);
  assert.ok(summary.score < 1);
});

test('someone whose smile is not picked up is offered a blink, never a head movement', () => {
  let checked = 0;
  for (let seed = 0; seed < 40; seed += 1) {
    const sim = new Sim({ mode: 'liveness', actions: ['smile', 'blink', 'turn_left', 'nod'], actionCount: 1, seed });
    sim.settle();
    if (sim.snap.action !== 'smile') continue;
    sim.hold({}, 10200);
    const swap = sim.events.find((e) => e.type === 'step_substituted');
    assert.equal(swap.to, 'blink', `seed ${seed}`);
    checked += 1;
  }
  assert.ok(checked > 3);
});

test('waiting out the expressions does not turn the check into head movements only', () => {
  // An attacker with something that can tilt but not blink or smile (a print, a
  // still on a screen) performs every head movement and waits out the rest.
  for (const mode of ['liveness', 'authenticate']) {
    for (let seed = 0; seed < 60; seed += 1) {
      const sim = new Sim({ mode, seed });
      for (let i = 0; i < 400; i += 1) {
        const snapshot = sim.snap;
        if (snapshot.status === 'completed' || snapshot.status === 'failed') break;
        if (snapshot.status === 'capturing') {
          sim.engine.resolveCapture(sim.engine.getPendingCapture().id, true, sim.now);
        } else if (snapshot.status === 'challenge' && snapshot.guidance !== 'action_passed') {
          if (snapshot.action === 'blink' || snapshot.action === 'smile') sim.hold({}, 1000);
          else sim.perform(snapshot.action);
        } else {
          sim.hold({}, 100);
        }
      }
      assert.equal(sim.snap.status, 'failed', `${mode} seed ${seed} must not complete`);
      assert.equal(sim.snap.failure, 'timeout');
      assert.equal(sim.engine.getSummary(), null);
    }
  }
});

test('a sequence fixed by the host is never changed on the device', () => {
  const sim = new Sim({ mode: 'liveness', randomize: false, actions: ['blink', 'smile', 'turn_left'] });
  assert.equal(sim.engine.config.substituteOnTimeout, false);
  sim.settle();
  sim.hold({}, 10200); // blink times out
  assert.equal(sim.count('step_substituted'), 0);
  assert.deepEqual([...sim.engine.sequence], ['blink', 'smile', 'turn_left']);
  assert.equal(sim.snap.action, 'blink', 'the same action is asked again');
});

test('an action is not swapped when no other action of its kind is available', () => {
  // Pool has one expression: letting it time out must not replace it.
  const sim = new Sim({ actions: ['smile', 'turn_left', 'nod'], actionCount: 3, seed: 4 });
  sim.settle();
  while (sim.snap.action !== 'smile' && sim.snap.status === 'challenge') {
    sim.perform(sim.snap.action);
    sim.hold({}, 800);
  }
  assert.equal(sim.snap.action, 'smile');
  sim.hold({}, 10200);
  assert.equal(sim.count('step_substituted'), 0);
  assert.equal(sim.snap.action, 'smile');
});

test('enroll repeats a timed-out action: every pose is needed', () => {
  const sim = new Sim({ mode: 'enroll', seed: 1 });
  sim.settle();
  const first = sim.snap.action;
  sim.hold({}, 10200);
  assert.equal(sim.count('step_substituted'), 0);
  assert.equal(sim.snap.action, first);
  assert.equal(sim.snap.status, 'challenge');
});

test('too many timeouts fail the session', () => {
  const sim = new Sim({ mode: 'liveness', seed: 5 });
  sim.settle();
  sim.hold({}, 31000);
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.snap.failure, 'timeout');
  assert.equal(sim.snap.guidance, 'failed');
  assert.equal(sim.count('step_timeout'), 3);
  assert.equal(sim.events.at(-1).type, 'failed');
  assert.equal(sim.engine.getSummary(), null);
});

test('the action clock keeps running while the face is briefly out of view', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false, maxTimeouts: 0, timing: { faceLostMs: 60000 } });
  sim.settle();
  sim.hold(null, 10200);
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.snap.failure, 'timeout');
});

test('getTimeRemaining counts down during an action only', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  assert.equal(sim.engine.getTimeRemaining(sim.now), null);
  sim.settle();
  const start = sim.engine.getTimeRemaining(sim.now);
  assert.equal(start, 10000);
  sim.hold({}, 1000);
  assert.ok(sim.engine.getTimeRemaining(sim.now) < start);
});

test('a session time limit fails the session when it runs out', () => {
  const sim = new Sim({ mode: 'liveness', timing: { sessionTimeoutMs: 4000 } });
  sim.settle();
  sim.hold({}, 4200);
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.snap.failure, 'session_expired');
});

// ---------------------------------------------------------------------------
// Continuity: one person from the first action to the last photo
// ---------------------------------------------------------------------------

test('losing the face mid-flow starts over with nothing carried across', () => {
  const sim = new Sim({ mode: 'liveness', seed: 11 });
  sim.settle();
  sim.perform(sim.snap.action);
  sim.hold({}, 800);
  assert.equal(sim.snap.completedSteps, 1);

  sim.hold(null, 1500);
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.snap.completedSteps, 0);
  assert.equal(sim.snap.guidance, 'no_face');
  const restart = sim.events.find((e) => e.type === 'restarted');
  assert.deepEqual({ reason: restart.reason, restarts: restart.restarts }, { reason: 'face_lost', restarts: 1 });

  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(sim.engine.getSummary().restarts, 1);
  assert.equal(sim.engine.getSummary().steps.length, 3);
  assert.equal(sim.count('started'), 2);
});

test('a dropped frame or two is not treated as losing the face', () => {
  const sim = new Sim({ mode: 'liveness', seed: 11 });
  sim.settle();
  const before = sim.snap;
  sim.hold(null, 250);
  assert.equal(sim.snap, before, 'snapshot untouched by a short dropout');
  assert.equal(sim.count('restarted'), 0);
  assert.equal(sim.count('face_lost'), 0);
});

test('losing the face before any action has started is not a restart', () => {
  const sim = new Sim({});
  sim.hold({}, 300);
  sim.hold(null, 3000);
  assert.equal(sim.count('restarted'), 0);
  assert.equal(sim.snap.guidance, 'no_face');
  assert.equal(sim.snap.faceDetected, false);
});

test('repeatedly losing the face fails the session', () => {
  const sim = new Sim({ mode: 'liveness', maxRestarts: 2 });
  for (let i = 0; i < 3; i += 1) {
    sim.settle();
    assert.equal(sim.snap.status, 'challenge', `run ${i}`);
    sim.hold(null, 1500);
  }
  assert.equal(sim.snap.status, 'failed');
  assert.equal(sim.snap.failure, 'face_lost');
});

test('a different face appearing somewhere else starts over', () => {
  const sim = new Sim({ mode: 'liveness', seed: 2 });
  sim.settle();
  sim.frame({ cx: 0.2, cy: 0.3, trackingId: 2 });
  const restart = sim.events.find((e) => e.type === 'restarted');
  assert.equal(restart.reason, 'face_changed');
  assert.equal(sim.snap.status, 'positioning');
});

test('a new tracking id in the same place is the same person re-acquired', () => {
  const sim = new Sim({ mode: 'liveness', seed: 2 });
  sim.settle();
  sim.hold({ trackingId: 2 }, 300);
  sim.hold({ trackingId: 3 }, 300);
  assert.equal(sim.count('restarted'), 0);
  assert.equal(sim.snap.status, 'challenge');
});

test('the same tracking id is trusted even when the box moves a lot', () => {
  const sim = new Sim({ actions: ['turn_left'], randomize: false });
  sim.settle();
  sim.frame({ cx: 0.15, cy: 0.2 });
  assert.equal(sim.count('restarted'), 0);
});

test('without tracking ids, a sudden jump or size change counts as a different face', () => {
  const jump = new Sim({ mode: 'liveness' }, { trackingId: undefined });
  jump.settle();
  jump.frame({ cx: 0.85 });
  assert.equal(jump.events.find((e) => e.type === 'restarted').reason, 'face_changed');

  const size = new Sim({ mode: 'liveness' }, { trackingId: undefined });
  size.settle();
  size.frame({ width: 0.2 });
  assert.equal(size.events.find((e) => e.type === 'restarted').reason, 'face_changed');

  const steady = new Sim({ mode: 'liveness' }, { trackingId: undefined });
  steady.settle();
  steady.frame({ cx: 0.55, width: 0.46 });
  assert.equal(steady.count('restarted'), 0);
});

test('a long silence from the camera restarts the flow', () => {
  const sim = new Sim({ mode: 'liveness', seed: 4 });
  sim.settle();
  sim.wait(5000); // app went to the background
  sim.frame({});
  assert.equal(sim.events.find((e) => e.type === 'restarted').reason, 'interrupted');
  assert.equal(sim.snap.status, 'positioning');
});

test('a long silence while still framing is not a restart', () => {
  const sim = new Sim({});
  sim.hold({}, 200);
  sim.wait(8000);
  sim.frame({});
  assert.equal(sim.count('restarted'), 0);
});

// ---------------------------------------------------------------------------
// Photos
// ---------------------------------------------------------------------------

test('taking a photo may pause the camera without the session being thrown away', () => {
  const sim = new Sim({ actionCount: 0 });
  sim.settle();
  sim.hold({}, 600);
  assert.equal(sim.snap.status, 'capturing');
  const request = sim.engine.getPendingCapture();
  sim.wait(6000); // no frames at all while the shutter is busy
  assert.equal(sim.engine.resolveCapture(request.id, true, sim.now), true);
  assert.equal(sim.snap.status, 'completed');
});

test('after an action photo the flow continues even if the first frames back are empty', () => {
  const sim = new Sim({ mode: 'enroll', actions: ['turn_left', 'blink'], randomize: false });
  sim.settle();
  sim.perform('turn_left');
  assert.equal(sim.snap.status, 'capturing');
  assert.equal(sim.snap.guidance, 'hold_pose');
  assert.equal(sim.snap.action, 'turn_left');
  const request = sim.engine.getPendingCapture();
  sim.wait(4000);
  assert.equal(sim.engine.resolveCapture(request.id, true, sim.now), true);
  assert.equal(sim.snap.guidance, 'action_passed');
  sim.hold(null, 200); // camera restarting
  assert.equal(sim.count('restarted'), 0);
  assert.equal(sim.run().status, 'completed');
});

test('a photo from a run that was thrown away is rejected', () => {
  const sim = new Sim({ actionCount: 0 });
  sim.settle();
  sim.hold({}, 600);
  const stale = sim.engine.getPendingCapture();
  assert.equal(sim.snap.status, 'capturing');

  sim.hold(null, 1500); // the person walks away while the photo is being taken
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.engine.getPendingCapture(), null);
  assert.equal(sim.engine.resolveCapture(stale.id, true, sim.now), false);
  assert.equal(sim.snap.status, 'positioning');

  // The next run asks for a fresh photo with a new id.
  sim.settle();
  sim.hold({}, 600);
  const fresh = sim.engine.getPendingCapture();
  assert.notEqual(fresh.id, stale.id);
  assert.equal(sim.engine.resolveCapture(fresh.id, true, sim.now), true);
});

test('unknown or repeated capture ids are ignored', () => {
  const sim = new Sim({ actionCount: 0 });
  assert.equal(sim.engine.resolveCapture(1, true, sim.now), false);
  sim.settle();
  sim.hold({}, 600);
  const request = sim.engine.getPendingCapture();
  assert.equal(sim.engine.resolveCapture(request.id + 5, true, sim.now), false);
  assert.equal(sim.snap.status, 'capturing');
  assert.equal(sim.engine.resolveCapture(request.id, true, sim.now), true);
  assert.equal(sim.engine.resolveCapture(request.id, true, sim.now), false);
});

test('a failed final photo is retried, and gives up after three failures', () => {
  const retry = new Sim({ actionCount: 0 });
  let attempts = 0;
  const end = retry.run({ onCapture: () => (attempts += 1) >= 2 });
  assert.equal(end.status, 'completed');
  assert.equal(attempts, 2);

  const giveUp = new Sim({ actionCount: 0 });
  const failed = giveUp.run({ onCapture: () => false });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.failure, 'capture_failed');
  assert.equal(giveUp.captures.length, 3);
});

test('a failed action photo does not stop the flow; the step records it', () => {
  const sim = new Sim({ mode: 'enroll', actions: ['turn_left'], randomize: false });
  const end = sim.run({ onCapture: (request) => request.kind === 'final' });
  assert.equal(end.status, 'completed');
  assert.equal(sim.engine.getSummary().steps[0].captured, false);
});

test('captureActions "all" photographs every action; "none" only the final one', () => {
  const all = new Sim({ actions: ['blink', 'turn_left'], randomize: false, captureActions: 'all' });
  all.run();
  assert.deepEqual(all.captures.map((c) => c.action), ['blink', 'turn_left', null]);

  const none = new Sim({ mode: 'enroll', actions: ['turn_left'], randomize: false, captureActions: 'none' });
  none.run();
  assert.deepEqual(none.captures.map((c) => c.kind), ['final']);
});

// ---------------------------------------------------------------------------
// Snapshot, events, reset
// ---------------------------------------------------------------------------

test('the snapshot object is reused until something actually changes', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  let notifications = 0;
  sim.engine.subscribe(() => (notifications += 1));

  const a = sim.frame({});
  const b = sim.frame({});
  assert.equal(a, b);
  assert.equal(notifications, 1); // no_face -> hold_still, once

  sim.settle();
  const before = notifications;
  const c = sim.frame({});
  const d = sim.frame({ yaw: 2 });
  assert.equal(c, d);
  assert.equal(notifications, before);
});

test('unsubscribing stops notifications and events', () => {
  const engine = new LivenessEngine({});
  let snapshots = 0;
  let events = 0;
  const offSnapshot = engine.subscribe(() => (snapshots += 1));
  const offEvents = engine.on(() => (events += 1));
  engine.process([makeFace({})], 1000);
  assert.equal(snapshots, 1);
  assert.equal(events, 1); // face_found
  offSnapshot();
  offEvents();
  engine.process([], 5000);
  assert.equal(snapshots, 1);
  assert.equal(events, 1);
});

test('events tell the whole story in order', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  sim.run();
  assert.deepEqual(sim.types(), [
    'face_found',
    'started',
    'step_started',
    'step_passed',
    'capture_requested',
    'completed',
  ]);
  const passed = sim.events.find((e) => e.type === 'step_passed');
  assert.equal(passed.action, 'blink');
  assert.ok(passed.durationMs >= 400, 'never faster than the minimum reaction time');
});

test('a listener may resolve the capture from inside the event', () => {
  const engine = new LivenessEngine({ actionCount: 0 });
  engine.on((event) => {
    if (event.type === 'capture_requested') engine.resolveCapture(event.request.id, true, 99999);
  });
  let now = 1000;
  for (let i = 0; i < 40 && engine.getSnapshot().status !== 'completed'; i += 1) {
    now += 66;
    engine.process([makeFace({})], now);
  }
  assert.equal(engine.getSnapshot().status, 'completed');
});

test('nothing moves once the session is over', () => {
  const sim = new Sim({ actions: ['blink'], randomize: false });
  const end = sim.run();
  const events = sim.events.length;
  assert.equal(sim.frame(null), end);
  assert.equal(sim.frame({ cx: 0.9 }), end);
  assert.equal(sim.events.length, events);
});

test('reset starts a fresh session after a failure', () => {
  const sim = new Sim({ mode: 'liveness', seed: 5 });
  sim.settle();
  sim.hold({}, 31000);
  assert.equal(sim.snap.status, 'failed');
  const firstId = sim.engine.sessionId;

  sim.engine.reset(sim.now);
  assert.equal(sim.snap.status, 'positioning');
  assert.equal(sim.snap.failure, null);
  assert.equal(sim.snap.completedSteps, 0);
  assert.notEqual(sim.engine.sessionId, firstId);

  const end = sim.run();
  assert.equal(end.status, 'completed');
  assert.equal(sim.engine.getSummary().timeouts, 0);
});

test('a configured sessionId is kept and reported', () => {
  const sim = new Sim({ sessionId: 'srv-nonce-123', actions: ['blink'], randomize: false });
  sim.run();
  assert.equal(sim.engine.sessionId, 'srv-nonce-123');
  assert.equal(sim.engine.getSummary().sessionId, 'srv-nonce-123');
  sim.engine.reset(sim.now);
  assert.equal(sim.engine.sessionId, 'srv-nonce-123');
});

test('faces with unusable numbers are dropped instead of corrupting the session', () => {
  const sim = new Sim({});
  const broken = makeFace({});
  broken.yaw = Number.NaN;
  const empty = makeFace({});
  empty.bounds.width = 0;
  assert.equal(sim.frame([broken, empty, null, undefined]).guidance, 'no_face');
});
