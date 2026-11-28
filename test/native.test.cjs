'use strict';

/**
 * The real <FaceScanner> rendered with stand-in camera modules and driven by a
 * simulated person through whole flows.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { world, resetWorld, makeFrame } = require('./native-stubs.cjs');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const realConsoleError = console.error;
console.error = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('react-test-renderer is deprecated')) return;
  realConsoleError(...args);
};

const React = require('react');
const { create } = require('react-test-renderer');
const { FaceScanner, defaultStrings } = require('../packages/react-native/dist/native/index.js');
const { FRAME_MS, Person } = require('./helpers.cjs');

const { act } = React;

/** What ML Kit reports for a physical pose: positive yaw is the user's own left on both platforms. */
function toMLKit(face) {
  return {
    bounds: face.bounds,
    yawAngle: face.yaw,
    pitchAngle: face.pitch,
    rollAngle: face.roll,
    leftEyeOpenProbability: face.leftEyeOpen ?? -1,
    rightEyeOpenProbability: face.rightEyeOpen ?? -1,
    smilingProbability: face.smile ?? -1,
    trackingId: face.trackingId ?? -1,
  };
}

/** A person holding a phone that is showing the scanner. */
class Device extends Person {
  constructor(t, props = {}, base = {}) {
    super(base);
    resetWorldIfNeeded();
    t.mock.timers.reset(); // a test may open the scanner more than once
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_700_000_000_000 });
    this.t = t;
    this.events = [];
    this.completed = [];
    this.failures = [];
    this.errors = [];
    this.current = null;
    this.props = {
      onComplete: (result) => this.completed.push(result),
      onFailure: (failure) => this.failures.push(failure),
      onError: (error) => this.errors.push(error),
      onEvent: (event) => {
        this.events.push(event);
        if (event.type === 'step_started') this.current = event.action;
        else if (['step_passed', 'restarted', 'completed', 'failed'].includes(event.type)) this.current = null;
      },
      ...props,
    };
    act(() => {
      this.renderer = create(React.createElement(FaceScanner, this.props));
    });
  }

  tick() {
    this.t.mock.timers.tick(FRAME_MS);
  }

  send(faces) {
    const callback = world.camera?.faceDetectionCallback;
    if (!callback) return;
    act(() => callback(faces.map(toMLKit), world.frame));
  }

  /** Let pending promises (photo capture, permission, verify) settle. */
  async flush() {
    await act(async () => {
      for (let i = 0; i < 15; i += 1) await Promise.resolve();
    });
  }

  rerender(props) {
    this.props = { ...this.props, ...props };
    act(() => this.renderer.update(React.createElement(FaceScanner, this.props)));
  }

  unmount() {
    act(() => this.renderer.unmount());
  }

  texts() {
    return this.renderer.root.findAllByType('Text').map((node) => node.children.join(''));
  }

  /** The main instruction line. */
  title() {
    return this.texts()[0];
  }

  has(text) {
    return this.texts().includes(text);
  }

  button(label) {
    return this.renderer.root
      .findAllByType('Pressable')
      .find(
        (node) =>
          node.props.accessibilityLabel === label ||
          node.findAllByType('Text').some((text) => text.children.join('') === label),
      );
  }

  async press(label) {
    const button = this.button(label);
    assert.ok(button, `no "${label}" button; on screen: ${this.texts().join(' | ')}`);
    await act(async () => {
      button.props.onPress();
      for (let i = 0; i < 15; i += 1) await Promise.resolve();
    });
  }

  progress() {
    const ring = this.renderer.root.findAll(
      (node) => node.type === 'View' && node.props.accessibilityRole === 'progressbar',
    )[0];
    return ring.props.accessibilityValue.now;
  }

  settle() {
    for (let i = 0; i < 60 && !this.events.some((e) => e.type === 'started'); i += 1) this.frame({});
  }

  count(type) {
    return this.events.filter((event) => event.type === type).length;
  }

  /** A cooperative person completes whatever is asked until the flow ends (or `until` is true). */
  async run({ until, maxIterations = 300 } = {}) {
    for (let i = 0; i < maxIterations; i += 1) {
      if (until ? until() : this.completed.length > 0 || this.failures.length > 0) return;
      if (this.current) this.perform(this.current);
      else this.hold({}, 100);
      await this.flush();
    }
    throw new Error(`flow did not finish; on screen: ${this.texts().join(' | ')}`);
  }
}

let worldDirty = false;
function resetWorldIfNeeded() {
  if (worldDirty) resetWorld();
  worldDirty = true;
}
/** Configure the fake device before the scanner mounts. */
function setup(changes) {
  resetWorld();
  Object.assign(world, changes);
  worldDirty = false;
}

// ---------------------------------------------------------------------------
// Camera access
// ---------------------------------------------------------------------------

test('asks for camera access when it opens, then starts the camera with the detector settings it needs', async (t) => {
  setup({ permission: 'not-determined', permissionAnswer: 'granted' });
  const device = new Device(t, { mode: 'authenticate' });
  assert.equal(world.camera, null);
  assert.ok(device.has(defaultStrings.loadingCamera));

  await device.flush();
  assert.equal(world.permissionRequests, 1);
  assert.equal(world.settingsOpened, 0);
  assert.ok(world.camera, 'camera mounted');
  assert.deepEqual(world.camera.faceDetectionOptions, {
    performanceMode: 'accurate',
    landmarkMode: 'all',
    contourMode: 'none',
    classificationMode: 'all',
    trackingEnabled: true,
    autoMode: true,
    cameraFacing: 'front',
  });
  assert.equal(world.camera.isActive, true);
  assert.equal(world.camera.photo, true);
  assert.equal(world.camera.enableZoomGesture, false);
  assert.equal(world.camera.device, world.device);
  assert.equal(world.camera.photoQualityBalance, 'speed');
  assert.equal(world.camera.isMirrored, true);
  assert.equal(world.camera.resizeMode, 'cover');
  assert.equal(device.title(), defaultStrings.guidance.no_face);
});

test('blocked access: the button opens settings, and coming back with access starts the camera', async (t) => {
  setup({ permission: 'denied', permissionAnswer: 'denied' });
  let cancelled = 0;
  const device = new Device(t, { onCancel: () => (cancelled += 1) });
  await device.flush();
  assert.equal(world.settingsOpened, 0, 'settings are never opened without a tap');
  assert.ok(device.has(defaultStrings.permissionTitle));
  assert.equal(world.camera, null);

  await device.press(defaultStrings.permissionButton);
  assert.equal(world.settingsOpened, 1);

  world.permission = 'granted';
  act(() => world.appStateListeners.forEach((listener) => listener('active')));
  assert.ok(world.camera, 'camera starts after returning from settings');
  assert.ok(!device.has(defaultStrings.permissionTitle));

  await device.press(defaultStrings.cancel);
  assert.equal(cancelled, 1);
});

test('a prompt the user answered "no" to does not send them to settings', async (t) => {
  setup({ permission: 'denied', permissionAnswer: 'denied', permissionDelayMs: 2000 });
  const device = new Device(t, {});
  t.mock.timers.tick(2000);
  await device.flush();

  await device.press(defaultStrings.permissionButton);
  t.mock.timers.tick(2000); // the user reads the system prompt, then declines
  await device.flush();
  assert.equal(world.permissionRequests, 2);
  assert.equal(world.settingsOpened, 0);
  assert.ok(device.has(defaultStrings.permissionTitle));
});

test('restricted access offers no button that cannot work', async (t) => {
  setup({ permission: 'restricted' });
  const device = new Device(t, {});
  await device.flush();
  assert.equal(world.permissionRequests, 0);
  assert.ok(device.has(defaultStrings.permissionTitle));
  assert.equal(device.button(defaultStrings.permissionButton), undefined);
});

test('a device without a front camera says so', async (t) => {
  setup({ device: undefined });
  const device = new Device(t, {});
  assert.ok(device.has(defaultStrings.noCamera));
  assert.equal(world.camera, null);
});

// ---------------------------------------------------------------------------
// Whole flows
// ---------------------------------------------------------------------------

test('authenticate: guidance, one action, the photo, then onComplete with everything a backend needs', async (t) => {
  const device = new Device(t, { mode: 'authenticate', actions: ['blink'], randomize: false, sessionId: 'srv-1' });
  device.frame({});
  assert.equal(device.title(), defaultStrings.guidance.hold_still);
  device.settle();
  assert.equal(device.title(), defaultStrings.actions.blink);
  assert.equal(device.progress(), 0);

  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(device.failures.length, 0);

  const result = device.completed[0];
  assert.equal(result.sessionId, 'srv-1');
  assert.equal(result.mode, 'authenticate');
  assert.deepEqual(result.steps.map((s) => s.action), ['blink']);
  assert.equal(result.score, 1);
  assert.equal(result.photos.length, 1);
  assert.equal(result.selfie, result.photos[0]);
  assert.deepEqual(
    { ...result.selfie, capturedAt: 0 },
    {
      path: '/tmp/photo-0.jpg',
      uri: 'file:///tmp/photo-0.jpg',
      width: 1080,
      height: 1440,
      isMirrored: true,
      orientation: 'portrait',
      kind: 'final',
      action: null,
      capturedAt: 0,
    },
  );
  assert.deepEqual(world.photos, [{ flash: 'off', enableShutterSound: false }]);

  assert.equal(device.title(), defaultStrings.guidance.completed);
  assert.equal(device.progress(), 100);
  assert.equal(world.camera.isActive, false, 'camera released once done');
});

test('enroll: each pose photo is labelled with its direction, plus the frontal photo', async (t) => {
  const device = new Device(t, { mode: 'enroll', seed: 3 });
  await device.run();
  const result = device.completed[0];
  assert.equal(result.mode, 'enroll');
  assert.equal(result.steps.length, 5);
  assert.deepEqual(
    result.photos.filter((p) => p.kind === 'action').map((p) => p.action).sort(),
    ['look_up', 'turn_left', 'turn_right'],
  );
  assert.equal(result.photos.at(-1).kind, 'final');
  assert.equal(result.selfie.kind, 'final');
  assert.equal(new Set(result.photos.map((p) => p.path)).size, 4, 'four distinct files');
});

test('liveness: three random actions with step counter and progress along the way', async (t) => {
  const device = new Device(t, { mode: 'liveness', seed: 9 });
  device.settle();
  assert.ok(device.has('Step 1 of 3'));
  await device.run({ until: () => device.count('step_passed') === 1 });
  assert.equal(device.progress(), 25);
  await device.run();
  assert.equal(device.completed[0].steps.length, 3);
  assert.equal(device.progress(), 100);
});

test('photos from a run that was abandoned are not in the result', async (t) => {
  const device = new Device(t, { mode: 'enroll', actions: ['turn_left', 'blink'], randomize: false });
  device.settle();
  device.perform('turn_left');
  await device.flush();
  assert.equal(world.photos.length, 1, 'the pose photo was taken');

  device.hold(null, 1500); // walks away
  assert.equal(device.count('restarted'), 1);

  await device.run();
  const result = device.completed[0];
  assert.equal(world.photos.length, 3, 'three photos were taken in total');
  assert.deepEqual(result.photos.map((p) => p.path), ['/tmp/photo-1.jpg', '/tmp/photo-2.jpg']);
  assert.equal(result.restarts, 1);
});

// ---------------------------------------------------------------------------
// verify
// ---------------------------------------------------------------------------

test('verify: the scanner waits for the backend before reporting success', async (t) => {
  let release;
  const received = [];
  const device = new Device(t, {
    mode: 'authenticate',
    actions: ['smile'],
    randomize: false,
    verify: (result) => {
      received.push(result);
      return new Promise((resolve) => (release = resolve));
    },
  });
  await device.run({ until: () => received.length === 1 });
  assert.equal(device.title(), defaultStrings.verifying);
  assert.equal(device.completed.length, 0, 'not reported until verified');
  assert.equal(received[0].selfie.kind, 'final');

  release(true);
  await device.flush();
  assert.equal(device.completed.length, 1);
  assert.equal(device.completed[0], received[0]);
  assert.equal(device.title(), defaultStrings.guidance.completed);
});

test('verify: a rejection shows the failure screen, and "Try again" runs a fresh session', async (t) => {
  let answer = false;
  const device = new Device(t, {
    mode: 'authenticate',
    actions: ['blink'],
    randomize: false,
    verify: async () => answer,
  });
  await device.run();
  assert.equal(device.completed.length, 0);
  assert.equal(device.failures[0].reason, 'rejected');
  assert.ok(device.has(defaultStrings.failedTitle));
  assert.ok(device.has(defaultStrings.verifyFailed));
  const firstSession = device.failures[0].sessionId;

  answer = true;
  device.failures.length = 0;
  await device.press(defaultStrings.retry);
  assert.ok(!device.has(defaultStrings.failedTitle));
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.notEqual(device.completed[0].sessionId, firstSession);
  assert.equal(device.completed[0].photos.length, 1, 'only the photo from the new session');
});

test('verify: an error from the backend call is reported, not swallowed', async (t) => {
  const device = new Device(t, {
    mode: 'authenticate',
    actions: ['blink'],
    randomize: false,
    verify: async () => {
      throw new Error('network down');
    },
  });
  await device.run();
  assert.deepEqual(
    { reason: device.failures[0].reason, message: device.failures[0].message },
    { reason: 'verify_error', message: 'network down' },
  );
  assert.equal(device.completed.length, 0);
});

// ---------------------------------------------------------------------------
// Failure
// ---------------------------------------------------------------------------

test('running out of time shows why, and allowRetry={false} leaves the next step to the host', async (t) => {
  const device = new Device(t, {
    actions: ['blink'],
    randomize: false,
    substituteOnTimeout: false,
    maxTimeouts: 0,
    allowRetry: false,
    onCancel: () => undefined,
  });
  device.settle();
  device.hold({}, 10200);
  assert.equal(device.failures.length, 1);
  assert.equal(device.failures[0].reason, 'timeout');
  assert.ok(device.has(defaultStrings.failedTitle));
  assert.ok(device.has(defaultStrings.failures.timeout));
  assert.equal(device.button(defaultStrings.retry), undefined);
  assert.ok(device.button(defaultStrings.cancel));
  assert.equal(world.camera.isActive, false);
});

test('a photo that fails is retried; three failures end the attempt', async (t) => {
  setup({});
  let calls = 0;
  world.takePhoto = () => {
    calls += 1;
    return calls < 3 ? Promise.reject(new Error('busy')) : Promise.resolve({ path: '/tmp/ok.jpg', width: 1, height: 1 });
  };
  const device = new Device(t, { actionCount: 0 });
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(device.completed[0].selfie.path, '/tmp/ok.jpg');
  assert.equal(calls, 3);

  setup({});
  world.takePhoto = () => Promise.reject(new Error('broken'));
  const broken = new Device(t, { actionCount: 0 });
  await broken.run();
  assert.equal(broken.failures[0].reason, 'capture_failed');
  assert.ok(broken.has(defaultStrings.failures.capture_failed));
});

test('a photo that never comes back times out instead of hanging the flow', async (t) => {
  setup({});
  world.takePhoto = () => new Promise(() => undefined);
  const device = new Device(t, { actionCount: 0, maxTimeouts: 9 });
  device.settle();
  device.hold({}, 700);
  assert.equal(world.photos.length, 1);

  t.mock.timers.tick(8000);
  await device.flush();
  device.hold({}, 700); // asked again after the first attempt was written off
  assert.equal(world.photos.length, 2);
});

test('a camera error is shown with a retry that restarts the camera', async (t) => {
  const device = new Device(t, {});
  assert.equal(world.cameraMounts, 1);
  act(() => world.camera.onError(Object.assign(new Error('device/camera-in-use'), { code: 'x' })));
  assert.ok(device.has(defaultStrings.cameraErrorTitle));
  assert.ok(device.has('device/camera-in-use'));
  assert.equal(device.errors[0].message, 'device/camera-in-use');
  assert.equal(world.camera, null, 'camera released while the error is shown');

  await device.press(defaultStrings.retry);
  assert.ok(!device.has(defaultStrings.cameraErrorTitle));
  assert.equal(world.cameraMounts, 2);
});

test('a crash while rendering is contained and can be retried', async (t) => {
  setup({ cameraThrows: true });
  const realError = console.error;
  console.error = () => undefined; // React logs the caught error
  let device;
  try {
    device = new Device(t, { onCancel: () => undefined });
  } finally {
    console.error = realError;
  }
  assert.ok(device.has(defaultStrings.failedTitle));
  assert.equal(device.errors[0].message, 'camera exploded');

  world.cameraThrows = false;
  await device.press(defaultStrings.retry);
  assert.ok(world.camera, 'scanner is back');
});

// ---------------------------------------------------------------------------
// Behaviour the host app relies on
// ---------------------------------------------------------------------------

test('the detector callback and options keep their identity across renders', async (t) => {
  const device = new Device(t, { mode: 'liveness', seed: 1, theme: { accent: '#ff0000' } });
  const callback = world.camera.faceDetectionCallback;
  const options = world.camera.faceDetectionOptions;

  device.settle();
  device.hold({}, 400);
  device.rerender({ theme: { accent: '#00ff00' }, strings: { retry: 'Again' } });
  device.hold({ cx: 0.9 }, 200);

  assert.equal(world.camera.faceDetectionCallback, callback, 'a new callback would rebuild the frame processor');
  assert.equal(world.camera.faceDetectionOptions, options, 'new options would recreate the native detector');
});

test('active={false} releases the camera and ignores frames', async (t) => {
  const device = new Device(t, { active: false });
  assert.equal(world.camera.isActive, false);
  device.hold({}, 1500);
  assert.equal(device.events.length, 0);

  device.rerender({ active: true });
  assert.equal(world.camera.isActive, true);
  device.settle();
  assert.equal(device.count('started'), 1);
});

test('the camera is released while the app is in the background', async (t) => {
  const device = new Device(t, {});
  assert.equal(world.camera.isActive, true);
  act(() => world.appStateListeners.forEach((listener) => listener('background')));
  assert.equal(world.camera.isActive, false);
  act(() => world.appStateListeners.forEach((listener) => listener('active')));
  assert.equal(world.camera.isActive, true);
});

test('changing the session props starts a new session', async (t) => {
  const device = new Device(t, { actions: ['blink'], randomize: false, sessionId: 'a' });
  device.settle();
  assert.equal(device.count('started'), 1);
  device.rerender({ sessionId: 'b' });
  await device.run();
  assert.equal(device.completed[0].sessionId, 'b');
});

test('unmounting while a photo is being taken is safe', async (t) => {
  setup({});
  let finish;
  world.takePhoto = () => new Promise((resolve) => (finish = resolve));
  const device = new Device(t, { actionCount: 0 });
  device.settle();
  device.hold({}, 700);
  assert.equal(world.photos.length, 1);
  device.unmount();
  finish({ path: '/tmp/late.jpg', width: 1, height: 1 });
  await device.flush();
  assert.equal(device.completed.length, 0);
});

test('guidance is announced for screen reader users', async (t) => {
  const device = new Device(t, { actions: ['blink'], randomize: false });
  device.frame({});
  device.settle();
  assert.deepEqual(world.announcements, [
    defaultStrings.guidance.no_face,
    defaultStrings.guidance.hold_still,
    defaultStrings.actions.blink,
  ]);
});

test('strings and theme can be overridden', async (t) => {
  const device = new Device(t, {
    actions: ['blink'],
    randomize: false,
    strings: { actions: { blink: 'Cligne des yeux' } },
    theme: { background: '#123456' },
    colorScheme: 'dark',
  });
  device.settle();
  assert.equal(device.title(), 'Cligne des yeux');
  const root = device.renderer.root.findAllByType('View')[0];
  const flat = Object.assign({}, ...[root.props.style].flat(Infinity).filter(Boolean));
  assert.equal(flat.backgroundColor, '#123456');
  assert.equal(flat.flex, 1, 'the outermost view is the themed root, with no wrapper around it');
});

// ---------------------------------------------------------------------------
// Lighting and the oval
// ---------------------------------------------------------------------------

test('a dark room is reported, and the flow starts once there is light', async (t) => {
  setup({ frame: makeFrame(12) });
  const device = new Device(t, { actions: ['blink'], randomize: false });
  device.hold({}, 2500);
  assert.equal(device.title(), defaultStrings.guidance.too_dark);
  assert.equal(device.count('started'), 0);

  world.frame = makeFrame(130);
  device.hold({}, 4000);
  assert.equal(device.count('started'), 1);
  assert.equal(device.title(), defaultStrings.actions.blink);
});

test('brightness is sampled a couple of times a second, not on every frame', async (t) => {
  const device = new Device(t, {});
  device.hold({}, 7000);
  assert.ok(world.frame.pixelReads >= 8 && world.frame.pixelReads <= 11, `read pixels ${world.frame.pixelReads} times in 7s`);
});

test('lightCheck={false} never reads pixels and never blocks on darkness', async (t) => {
  setup({ frame: makeFrame(5) });
  const device = new Device(t, { actions: ['blink'], randomize: false, lightCheck: false });
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(world.frame.pixelReads, 0);
  assert.equal(device.completed[0].brightness, null);
});

test('a device that cannot hand over frame pixels simply runs without the light check', async (t) => {
  setup({});
  let attempts = 0;
  world.frame = {
    width: 640,
    height: 480,
    toArrayBuffer() {
      attempts += 1;
      throw new Error('Frame is already closed');
    },
  };
  const device = new Device(t, { actions: ['blink'], randomize: false });
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(attempts, 1, 'not retried on every frame');
  assert.equal(device.errors.length, 0);
});

test('the measured brightness is part of the result', async (t) => {
  setup({ frame: makeFrame(102) });
  const device = new Device(t, { actions: ['blink'], randomize: false });
  await device.run();
  assert.equal(device.completed[0].brightness, 0.4);
});

test('the frame is an upright oval, and the ring follows its shape', async (t) => {
  const device = new Device(t, { previewSize: 200 });
  const ring = device.renderer.root.findAll(
    (node) => node.type === 'View' && node.props.accessibilityRole === 'progressbar',
  )[0];
  const { width, height } = ring.props.style;
  assert.equal(width, 226);
  assert.ok(Math.abs(height / width - 1.3) < 1e-9, 'ring is 1.3 times as tall as it is wide');

  const circle = new Device(t, { previewSize: 200, previewAspect: 1 });
  const round = circle.renderer.root.findAll(
    (node) => node.type === 'View' && node.props.accessibilityRole === 'progressbar',
  )[0];
  assert.equal(round.props.style.width, round.props.style.height);
});

// ---------------------------------------------------------------------------
// Left and right on each platform
// ---------------------------------------------------------------------------

test('"turn left" means the user\'s own left on Android and on iOS', async (t) => {
  for (const os of ['android', 'ios']) {
    setup({ os });
    const device = new Device(t, { actions: ['turn_left'], randomize: false, finalCapture: false });
    await device.run();
    assert.equal(device.completed.length, 1, os);
  }
});

test('invertYaw swaps left and right for a device that reports them the other way round', async (t) => {
  const device = new Device(t, { actions: ['turn_left'], randomize: false, finalCapture: false, invertYaw: true });
  device.settle();
  device.perform('turn_left');
  assert.equal(device.title(), defaultStrings.guidance.turn_other_way);
  assert.equal(device.count('step_passed'), 0);
  device.perform('turn_right');
  assert.equal(device.count('step_passed'), 1);
});
