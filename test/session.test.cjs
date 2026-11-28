'use strict';

/**
 * ScanSession on its own: photos, verify, timeouts and host callbacks.
 * Time is driven by mocked timers; photos are plain objects.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

// The session keeps time with performance.now(); tests move time by mocking Date.
performance.now = () => Date.now();

const { ScanSession } = require('../packages/web/dist/core/index.js');
const { FRAME_MS, Person } = require('./helpers.cjs');

const flush = async () => {
  for (let i = 0; i < 15; i += 1) await Promise.resolve();
};

/** A person in front of a ScanSession. */
class Scan extends Person {
  constructor(t, options = {}) {
    super();
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_700_000_000_000 });
    this.t = t;
    this.taken = [];
    this.discarded = [];
    this.completed = [];
    this.failures = [];
    this.events = [];
    this.current = null;
    this.session = new ScanSession({
      capture: async (request) => {
        const photo = { id: `photo-${this.taken.length + 1}`, for: request.kind };
        this.taken.push(photo);
        return photo;
      },
      discard: (photo) => this.discarded.push(photo.id),
      onComplete: (result) => this.completed.push(result),
      onFailure: (failure) => this.failures.push(failure),
      onEvent: (event) => {
        this.events.push(event);
        if (event.type === 'step_started') this.current = event.action;
        else if (['step_passed', 'restarted', 'completed', 'failed'].includes(event.type)) this.current = null;
      },
      ...options,
    });
    this.session.start();
  }

  tick() {
    this.t.mock.timers.tick(FRAME_MS);
  }

  send(faces) {
    this.session.feed(faces);
  }

  get phase() {
    return this.session.getState().phase;
  }

  async run({ until, maxIterations = 300 } = {}) {
    for (let i = 0; i < maxIterations; i += 1) {
      if (until ? until() : this.completed.length > 0 || this.failures.length > 0) return;
      if (this.current) this.perform(this.current);
      else this.hold({}, 100);
      await flush();
    }
    throw new Error(`session did not finish; phase ${this.phase}`);
  }
}

test('photos handed to the host are never discarded afterwards', async (t) => {
  const scan = new Scan(t, { config: { mode: 'enroll', actions: ['turn_left', 'blink'], randomize: false } });
  await scan.run();
  assert.equal(scan.phase, 'success');
  const delivered = scan.completed[0].photos.map((photo) => photo.id);
  assert.deepEqual(delivered, ['photo-1', 'photo-2']);
  assert.equal(scan.session.getState().result, scan.completed[0]);

  scan.session.stop(); // the screen unmounts, or the web scanner is destroyed
  assert.deepEqual(scan.discarded, [], 'stop() leaves delivered photos alone');
  scan.session.start();
  scan.session.restart(); // "Scan again"
  assert.deepEqual(scan.discarded, []);
});

test('photos from a run that is thrown away are discarded, and only those', async (t) => {
  const scan = new Scan(t, { config: { mode: 'enroll', actions: ['turn_left', 'blink'], randomize: false } });
  scan.hold({}, 1000);
  scan.perform('turn_left');
  await flush();
  assert.equal(scan.taken.length, 1);

  scan.hold(null, 1500); // walks away: the run restarts
  assert.deepEqual(scan.discarded, ['photo-1']);

  await scan.run();
  assert.deepEqual(scan.completed[0].photos.map((photo) => photo.id), ['photo-2', 'photo-3']);
  assert.deepEqual(scan.discarded, ['photo-1']);
});

test('photos passed to verify are the host\'s too, whatever the verdict', async (t) => {
  const scan = new Scan(t, { config: { actions: ['blink'], randomize: false }, verify: async () => false });
  await scan.run();
  assert.equal(scan.failures[0].reason, 'rejected');
  assert.deepEqual(scan.discarded, []);
  scan.session.restart();
  assert.deepEqual(scan.discarded, []);
});

test('a photo that arrives after the time limit is discarded, and a fresh one is asked for', async (t) => {
  let release;
  let calls = 0;
  const scan = new Scan(t, {
    config: { actionCount: 0, maxTimeouts: 9 },
    captureTimeoutMs: 2000,
    capture: () => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => (release = resolve));
      return Promise.resolve({ id: `photo-${calls}` });
    },
  });
  scan.hold({}, 1500);
  assert.equal(calls, 1);
  t.mock.timers.tick(2000); // the first photo is written off
  await flush();
  release({ id: 'photo-1' }); // ...and then turns up
  await flush();
  assert.deepEqual(scan.discarded, ['photo-1']);

  await scan.run();
  assert.deepEqual(scan.completed[0].photos.map((photo) => photo.id), ['photo-2']);
});

test('a capture function that throws synchronously counts as a failed photo', async (t) => {
  let calls = 0;
  const scan = new Scan(t, {
    config: { actionCount: 0 },
    capture: () => {
      calls += 1;
      if (calls === 1) throw new Error('camera busy');
      return Promise.resolve({ id: 'ok' });
    },
  });
  await scan.run();
  assert.equal(scan.completed[0].selfie.id, 'ok');
});

test('a host callback that throws cannot hang or break the scan, and its error still surfaces', async (t) => {
  const scan = new Scan(t, {
    config: { mode: 'enroll', actions: ['turn_left'], randomize: false },
    onEvent: (event) => {
      scan.events.push(event);
      if (event.type === 'step_started') scan.current = event.action;
      else if (event.type === 'step_passed') scan.current = null;
      if (event.type === 'capture_requested' || event.type === 'completed') throw new Error(`host bug on ${event.type}`);
    },
    onComplete: (result) => {
      scan.completed.push(result);
      throw new Error('host bug in onComplete');
    },
  });

  // Surfacing happens on a timer, so collect what the timers throw while driving the flow.
  const surfaced = [];
  const realTick = scan.tick.bind(scan);
  scan.tick = () => {
    try {
      realTick();
    } catch (error) {
      surfaced.push(error.message);
    }
  };
  await scan.run();
  try {
    t.mock.timers.tick(10);
  } catch (error) {
    surfaced.push(error.message);
  }

  assert.equal(scan.phase, 'success');
  assert.equal(scan.completed[0].photos.length, 2, 'both photos were still taken');
  assert.ok(surfaced.includes('host bug on capture_requested'), surfaced.join(', '));
});

test('stopping and starting again while verify is running does not leave the session stuck', async (t) => {
  let release;
  let verifications = 0;
  const scan = new Scan(t, {
    config: { actions: ['blink'], randomize: false },
    verify: () => {
      verifications += 1;
      return verifications === 1 ? new Promise((resolve) => (release = resolve)) : true;
    },
  });
  await scan.run({ until: () => scan.phase === 'verifying' });

  scan.session.stop();
  scan.session.start();
  assert.equal(scan.phase, 'scanning', 'the dropped verification is not waited for');
  release(true);
  await flush();
  assert.equal(scan.completed.length, 0, 'the stale answer is ignored');

  await scan.run();
  assert.equal(scan.completed.length, 1);
  assert.equal(verifications, 2);
});

test('frames at the camera rate are not thinned out by timer jitter', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const session = new ScanSession({ capture: async () => ({}) });
  session.start();
  let processed = 0;
  const realProcess = session.engine.process.bind(session.engine);
  session.engine.process = (...args) => {
    processed += 1;
    return realProcess(...args);
  };
  // 30 fps with a millisecond or two of jitter either way.
  const gaps = [33, 34, 32, 35, 31, 33, 34, 33, 32, 34];
  for (let i = 0; i < 300; i += 1) {
    t.mock.timers.tick(gaps[i % gaps.length]);
    session.feed([]);
  }
  assert.ok(processed >= 295, `only ${processed} of 300 frames were processed`);
});

test('maxFps still caps a fast camera, and a nonsense value simply means no cap', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 });
  const count = (maxFps) => {
    const session = new ScanSession({ capture: async () => ({}), maxFps });
    session.start();
    let processed = 0;
    const realProcess = session.engine.process.bind(session.engine);
    session.engine.process = (...args) => {
      processed += 1;
      return realProcess(...args);
    };
    for (let i = 0; i < 240; i += 1) {
      t.mock.timers.tick(i % 3 === 0 ? 16 : 17); // 60 fps
      session.feed([]);
    }
    return processed;
  };
  const capped = count(30);
  assert.ok(capped >= 115 && capped <= 125, `60 fps capped at 30 processed ${capped} of 240`);
  assert.equal(count(0), 240);
  assert.equal(count(Number.NaN), 240);
});

test('frames are ignored while paused, before start and once the scan is over', async (t) => {
  const scan = new Scan(t, { config: { actions: ['blink'], randomize: false } });
  scan.session.setPaused(true);
  scan.hold({}, 2000);
  assert.equal(scan.events.length, 0);
  scan.session.setPaused(false);
  await scan.run();
  const events = scan.events.length;
  scan.hold({ cx: 0.9 }, 1000);
  assert.equal(scan.events.length, events);
});
