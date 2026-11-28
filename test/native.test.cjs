'use strict';

/**
 * The real <FaceScanner> rendered with stand-in camera modules and driven by a
 * simulated person through whole flows.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { world, resetWorld } = require('./native-stubs.cjs');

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

/**
 * What ML Kit reports for a physical pose: positive yaw is the user's own left
 * on both platforms. Positions are in the detector's camera coordinates, which
 * the fake camera treats as fractions of the upright frame.
 */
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
    const output = world.camera?.outputs?.find((entry) => entry.kind === 'faces');
    if (!output) return;
    this.measurePreview();
    act(() => output.options.onFacesDetected(faces.map(toMLKit)));
  }

  /** The size the scanner gave the camera preview on screen, which is what positions are mapped onto. */
  measurePreview() {
    let node = this.renderer.root.findAll((entry) => entry.type === 'Camera')[0];
    while (node && node.type !== 'View') node = node.parent;
    if (!node) return;
    const style = Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
    world.view = { width: style.width, height: style.height };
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
  setup({ permission: 'not-determined', permissionAnswer: 'authorized' });
  const device = new Device(t, { mode: 'authenticate' });
  assert.equal(world.camera, null);
  assert.ok(device.has(defaultStrings.loadingCamera));

  await device.flush();
  assert.equal(world.permissionRequests, 1);
  assert.equal(world.settingsOpened, 0);
  assert.ok(world.camera, 'camera mounted');
  const [photos, faces] = world.camera.outputs;
  assert.equal(world.camera.outputs.length, 2, 'one output for photos and one for faces');
  assert.deepEqual(photos.options, {
    targetResolution: { width: 1440, height: 1920 },
    containerFormat: 'jpeg',
    quality: 0.9,
    qualityPrioritization: 'speed',
  });
  const { onFacesDetected, onError, ...detection } = faces.options;
  assert.equal(typeof onFacesDetected, 'function');
  assert.equal(typeof onError, 'function');
  assert.deepEqual(detection, {
    performanceMode: 'accurate',
    runClassifications: true,
    runLandmarks: false,
    runContours: false,
    trackingEnabled: true,
    autoMode: true,
    cameraFacing: 'front',
    outputResolution: 'preview',
  });
  assert.equal(world.camera.isActive, true);
  assert.equal(world.camera.device, world.device);
  assert.equal(world.camera.mirrorMode, 'auto');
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

  world.permission = 'authorized';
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

test('a first "no" on Android leaves a way forward, not an endless spinner', async (t) => {
  // After one refusal Android may still be asked again, and reports the permission as not decided.
  setup({ permission: 'not-determined', permissionAnswer: 'not-determined' });
  const device = new Device(t, {});
  assert.ok(device.has(defaultStrings.loadingCamera), 'busy while the system prompt is up');
  await device.flush();
  assert.ok(!device.has(defaultStrings.loadingCamera), 'not left waiting once the prompt has been answered');
  assert.ok(device.has(defaultStrings.permissionTitle));
  assert.ok(device.button(defaultStrings.permissionButton), 'the user can ask again');
  assert.equal(world.permissionRequests, 1);

  world.permissionAnswer = 'authorized';
  world.permissionDelayMs = 2000; // the prompt stays up while the user reads it
  await device.press(defaultStrings.permissionButton);
  assert.ok(device.has(defaultStrings.loadingCamera), 'busy again while the second prompt is up');
  t.mock.timers.tick(2000);
  await device.flush();
  assert.equal(world.permissionRequests, 2);
  assert.equal(world.settingsOpened, 0);
  assert.ok(world.camera, 'camera starts once access is given');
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

test('while the system is still listing its cameras the scanner waits instead of reporting none', async (t) => {
  setup({ deviceListIsSlow: true });
  const device = new Device(t, { actions: ['blink'], randomize: false });
  assert.ok(device.has(defaultStrings.loadingCamera), 'shows that the camera is starting');
  assert.ok(!device.has(defaultStrings.noCamera));
  assert.equal(world.camera, null);

  await device.flush();
  assert.ok(world.camera, 'camera mounted once the list arrived');
  assert.ok(!device.has(defaultStrings.loadingCamera));
  await device.run();
  assert.equal(device.completed.length, 1);
});

test('a camera that appears later (plugged in, or freed by another app) is picked up', async (t) => {
  setup({ device: undefined });
  const device = new Device(t, {});
  assert.ok(device.has(defaultStrings.noCamera));

  world.device = { id: 'front-1', position: 'front', lensAperture: 2.2 };
  act(() => world.deviceListeners.forEach((listener) => listener([world.device])));
  assert.ok(world.camera, 'camera mounted');
  assert.equal(world.camera.device, world.device);
  assert.ok(!device.has(defaultStrings.noCamera));
});

test('frames that arrive before the preview is laid out are skipped, not misread', async (t) => {
  setup({ previewReady: false });
  const device = new Device(t, { actions: ['blink'], randomize: false });
  device.hold({}, 1000);
  assert.equal(device.count('started'), 0);
  assert.equal(device.errors.length, 0);

  world.previewReady = true;
  await device.run();
  assert.equal(device.completed.length, 1);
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
      orientation: 'up',
      kind: 'final',
      action: null,
      capturedAt: 0,
    },
  );
  assert.deepEqual(world.photos, [{ flashMode: 'off', enableShutterSound: false }]);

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
    return calls < 3 ? Promise.reject(new Error('busy')) : Promise.resolve({ filePath: '/tmp/ok.jpg', width: 1, height: 1 });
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

test('the camera outputs keep their identity across renders', async (t) => {
  const device = new Device(t, { mode: 'liveness', seed: 1, theme: { accent: '#ff0000' } });
  const outputs = world.camera.outputs;

  device.settle();
  device.hold({}, 400);
  device.rerender({ theme: { accent: '#00ff00' }, strings: { retry: 'Again' }, onEvent: () => undefined });
  device.hold({ cx: 0.9 }, 200);

  assert.equal(world.camera.outputs, outputs, 'a new list of outputs would restart the camera');
  assert.equal(world.detectors.length, 1, 'the native face detector was created once');
  assert.equal(world.photoOutputs.length, 1, 'the photo output was created once');
});

test('a frame the detector could not analyse is reported once and does not stop the scan', async (t) => {
  const device = new Device(t, { actions: ['blink'], randomize: false });
  const faces = world.camera.outputs.find((entry) => entry.kind === 'faces');
  act(() => faces.options.onError(new Error('ML Kit hiccup')));
  act(() => faces.options.onError(new Error('ML Kit hiccup')));
  assert.equal(device.errors.length, 1);
  assert.equal(device.errors[0].message, 'ML Kit hiccup');
  assert.ok(!device.has(defaultStrings.cameraErrorTitle));

  await device.run();
  assert.equal(device.completed.length, 1);
});

test('the photo size and quality can be chosen, and camera props the scanner depends on cannot be overridden', async (t) => {
  new Device(t, {
    photoResolution: { width: 720, height: 960 },
    photoQuality: 0.7,
    cameraProps: { constraints: [{ fps: 30 }], mirrorMode: 'off', resizeMode: 'contain', isActive: false, outputs: [] },
  });
  const [photos] = world.camera.outputs;
  assert.deepEqual(photos.options.targetResolution, { width: 720, height: 960 });
  assert.equal(photos.options.quality, 0.7);
  assert.deepEqual(world.camera.constraints, [{ fps: 30 }]);
  assert.equal(world.camera.mirrorMode, 'auto');
  assert.equal(world.camera.resizeMode, 'cover');
  assert.equal(world.camera.isActive, true);
  assert.equal(world.camera.outputs.length, 2);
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
  finish({ filePath: '/tmp/late.jpg', width: 1, height: 1 });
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
  // A camera at its limits: slow shutter and very high ISO.
  setup({ exposure: { iso: 6400, exposureDuration: 1 / 15, reads: 0 } });
  const device = new Device(t, { actions: ['blink'], randomize: false });
  device.hold({}, 2500);
  assert.equal(device.title(), defaultStrings.guidance.too_dark);
  assert.equal(device.count('started'), 0);

  world.exposure = { iso: 200, exposureDuration: 1 / 60, reads: 0 };
  device.hold({}, 4000);
  assert.equal(device.count('started'), 1);
  assert.equal(device.title(), defaultStrings.actions.blink);
});

test('the light level is read a couple of times a second, not on every frame', async (t) => {
  const device = new Device(t, {});
  device.hold({}, 7000);
  const reads = world.exposure.reads;
  assert.ok(reads >= 8 && reads <= 11, `asked the camera ${reads} times in 7s`);
});

test('lightCheck={false} never asks the camera and never blocks on darkness', async (t) => {
  setup({ exposure: { iso: 6400, exposureDuration: 1 / 15, reads: 0 } });
  const device = new Device(t, { actions: ['blink'], randomize: false, lightCheck: false });
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(world.exposure.reads, 0);
  assert.equal(device.completed[0].brightness, null);
});

/** Frames for a while, letting snapshot reads (which are asynchronous) come back in between. */
async function watch(device, overrides, ms) {
  for (let elapsed = 0; elapsed < ms; elapsed += 330) {
    device.hold(overrides, 330);
    await device.flush();
  }
}

test('a camera that does not report its exposure is measured from the preview instead', async (t) => {
  // Cameras without manual exposure support answer 0 for both readings. The room is dark.
  setup({ exposure: { iso: 0, exposureDuration: 0, reads: 0 } });
  world.snapshot.grey = 14;
  const device = new Device(t, { actions: ['blink'], randomize: false });
  await watch(device, {}, 3000); // less than the six seconds after which the scanner carries on regardless
  assert.ok(world.exposure.reads >= 4 && world.exposure.reads <= 5, 'the camera was asked a few times');
  assert.ok(world.snapshot.taken >= 2, 'the preview was looked at instead');
  assert.ok(world.snapshot.taken <= 3, `but not on every frame (${world.snapshot.taken} snapshots in 3 s)`);
  assert.equal(device.title(), defaultStrings.guidance.too_dark);
  assert.equal(device.count('started'), 0);

  world.snapshot.grey = 130;
  await watch(device, {}, 5000);
  assert.equal(device.count('started'), 1, 'with light the flow starts');
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(world.exposure.reads, 5, 'the camera is left alone once it has not answered five times');
  assert.ok(Math.abs(device.completed[0].brightness - 130 / 255) < 0.08, `reported ${device.completed[0].brightness}`);
  assert.equal(world.snapshot.released, world.snapshot.taken * 2, 'every snapshot and its small copy was released');
  assert.equal(device.errors.length, 0);
});

test('a camera that reports its exposure is never snapshotted', async (t) => {
  const device = new Device(t, { actions: ['blink'], randomize: false });
  await watch(device, { cx: 0.95 }, 5000);
  await device.run();
  assert.equal(world.snapshot.taken, 0);
  assert.ok(world.exposure.reads > 3);
});

test('a camera whose exposure read-out only starts after a moment is not written off', async (t) => {
  // Some cameras answer 0 until auto-exposure has settled. Snapshots are not available here (as on iOS).
  setup({ exposure: { iso: 0, exposureDuration: 0, reads: 0 } });
  world.snapshot.broken = true;
  const device = new Device(t, { actions: ['blink'], randomize: false });
  await watch(device, { cx: 0.95 }, 1500);
  world.exposure = { iso: 100, exposureDuration: 1 / 64, reads: 0 };
  await watch(device, { cx: 0.95 }, 3000);
  await device.run();
  assert.equal(device.completed[0].brightness, 0.5, 'the exposure reading is used once it arrives');
});

test('whatever order the snapshot stores its colours in, the brightness is the same', async (t) => {
  for (const format of ['RGBA', 'BGRA', 'ARGB', 'XBGR']) {
    setup({ exposure: { iso: 0, exposureDuration: 0, reads: 0 } });
    world.snapshot.format = format;
    world.snapshot.grey = 102;
    const device = new Device(t, { actions: ['blink'], randomize: false });
    await watch(device, { cx: 0.95 }, 7000);
    await device.run();
    assert.ok(Math.abs(device.completed[0].brightness - 0.4) < 0.01, `${format}: ${device.completed[0].brightness}`);
  }
});

test('when neither the exposure nor a snapshot can be read the scan simply runs without the light check', async (t) => {
  setup({ exposure: { iso: 0, exposureDuration: 0, reads: 0 } });
  world.snapshot.broken = true;
  const device = new Device(t, { actions: ['blink'], randomize: false, timing: { sessionTimeoutMs: 0 } });
  await watch(device, { cx: 0.95 }, 12000); // off to one side, so nothing starts while the meter gives up
  assert.equal(world.exposure.reads, 5);
  assert.equal(world.snapshot.taken, 3, 'tried a few times, then left alone');
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(world.snapshot.taken, 3);
  assert.equal(device.completed[0].brightness, null);
  assert.equal(device.errors.length, 0);
});

test('the photo size describes the upright picture even when the file is stored sideways', async (t) => {
  setup({});
  // What a phone's front camera returns: sensor-shaped pixels plus a note on how to turn them.
  world.takePhoto = () =>
    Promise.resolve({ filePath: '/tmp/side.jpg', width: 1920, height: 1440, orientation: 'left', isMirrored: true });
  const device = new Device(t, { actionCount: 0 });
  await device.run();
  const { width, height, orientation } = device.completed[0].selfie;
  assert.deepEqual({ width, height, orientation }, { width: 1440, height: 1920, orientation: 'left' });
});

test('the measured light level is part of the result', async (t) => {
  // f/2 at 1/64 s and ISO 100 is exposure value 8, the middle of the scale.
  setup({ exposure: { iso: 100, exposureDuration: 1 / 64, reads: 0 } });
  const device = new Device(t, { actions: ['blink'], randomize: false });
  await device.run();
  assert.equal(device.completed[0].brightness, 0.5);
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

// ---------------------------------------------------------------------------
// Motion: the screen reacts to the person
// ---------------------------------------------------------------------------

const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
const all = (device, predicate) => device.renderer.root.findAll(predicate);

/** The value the ring is being animated towards (the fake Animated jumps straight there). */
function ringValue(device) {
  const ring = all(device, (node) => node.type === 'View' && node.props.accessibilityRole === 'progressbar')[0];
  const spinner = ring.findAll((node) => node.type === 'Animated.View')[0];
  return flat(spinner.props.style).transform[0].rotate.of.value;
}
const coachNode = (device) =>
  all(device, (node) => node.type === 'Animated.View' && node.props.importantForAccessibility === 'no-hide-descendants')[0];
/** How far the coach's features sit to the side: -1 fully left, 1 fully right. */
function coachTurn(device) {
  const head = coachNode(device).findAll((node) => node.type === 'Animated.View')[1];
  return flat(head.props.style).transform[0].scaleX.of.value;
}
const chevrons = (device, angle) =>
  all(device, (node) => node.type === 'View' && flat(node.props.style).borderLeftWidth > 0 && flat(node.props.style).transform?.[0]?.rotate === angle);
const flashes = (device) =>
  all(device, (node) => node.type === 'Animated.View' && flat(node.props.style).backgroundColor === '#FFFFFF');
const ticks = (device) =>
  all(device, (node) => node.type === 'View' && flat(node.props.style).borderRightWidth > 0 && flat(node.props.style).transform?.[0]?.rotate === '45deg');

test('the ring follows the head while an action is carried out, without waiting for the step to pass', async (t) => {
  const device = new Device(t, { actions: ['turn_left'], randomize: false });
  device.settle();
  device.hold({}, 700);
  assert.equal(ringValue(device), 0);

  // Two parts in this session (the action and the final photo), so half a turn is a quarter of the ring.
  device.frame({ yaw: 9 });
  assert.ok(Math.abs(ringValue(device) - 0.25) < 0.01, `ring at ${ringValue(device)}`);
  device.frame({ yaw: 15 });
  const further = ringValue(device);
  assert.ok(further > 0.4 && further < 0.5, `ring at ${further}`);
  device.frame({ yaw: 5 });
  assert.ok(ringValue(device) < 0.2, 'turning back lets the ring retreat');
  assert.equal(device.progress(), 0, 'what is announced to screen readers only counts finished steps');

  device.frame({ yaw: 24 });
  assert.equal(device.count('step_passed'), 1);
  assert.equal(ringValue(device), 0.5);
  await device.run();
  assert.equal(ringValue(device), 1);
});

test('after a restart part-way through the first action the ring goes back to empty', async (t) => {
  for (const interruption of ['a different face', 'the camera going quiet']) {
    const device = new Device(t, { actions: ['turn_left', 'blink'], randomize: false });
    device.settle();
    device.hold({}, 700);
    device.frame({ yaw: 12 });
    assert.ok(ringValue(device) > 0.15, `${interruption}: the ring had moved (${ringValue(device)})`);

    if (interruption === 'a different face') {
      device.frame({ cx: 0.2, cy: 0.3, width: 0.3, trackingId: 9 });
    } else {
      t.mock.timers.tick(4000);
      device.frame({});
    }
    assert.equal(device.count('restarted'), 1, interruption);
    device.hold({}, 200);
    assert.equal(ringValue(device), 0, `${interruption}: nothing is finished, so the ring is empty again`);
  }
});

test('"Try again" after a failure starts with an empty ring', async (t) => {
  const device = new Device(t, { actions: ['turn_left'], randomize: false, maxTimeouts: 0 });
  device.settle();
  device.hold({}, 700);
  device.hold({ yaw: 12 }, 11_000); // half way, until the action times out
  assert.equal(device.failures.length, 1);
  await device.press(defaultStrings.retry);
  device.hold({}, 300);
  assert.equal(ringValue(device), 0);
});

test('the coach copies the head and points the way for the action', async (t) => {
  const device = new Device(t, { actions: ['turn_left', 'look_up', 'blink'], randomize: false, finalCapture: false });
  assert.ok(coachNode(device), 'the coach is on screen');
  assert.equal(chevrons(device, '45deg').length, 0, 'no hint before an action is asked for');

  device.settle();
  assert.equal(chevrons(device, '45deg').length, 2, 'two chevrons point left (the mirror image of the user\'s left)');
  device.hold({ yaw: 22 }, 300);
  assert.ok(coachTurn(device) < -0.5, `the coach looks left with the user (${coachTurn(device)})`);
  device.hold({ yaw: -22 }, 400);
  assert.ok(coachTurn(device) > 0.5, 'and right when the user looks right');

  device.perform('turn_left');
  device.hold({}, 900);
  assert.equal(device.current, 'look_up');
  assert.equal(chevrons(device, '45deg').length, 0);
  assert.equal(chevrons(device, '135deg').length, 2, 'the hint now points up');

  device.perform('look_up');
  device.hold({}, 900);
  assert.equal(device.current, 'blink');
  for (const angle of ['45deg', '135deg', '225deg', '315deg']) assert.equal(chevrons(device, angle).length, 0, 'expressions need no arrow');
});

test('a photo flashes like a shutter and success shows a tick', async (t) => {
  const { Flash } = require('../packages/react-native/dist/native/motion.js');
  const device = new Device(t, { mode: 'enroll', sequence: ['turn_left', 'blink'] });
  const flash = () => device.renderer.root.findByType(Flash).props.trigger;
  assert.equal(flashes(device).length, 1);
  assert.equal(ticks(device).length, 0);
  const before = flash();
  await device.run();
  assert.equal(device.completed[0].photos.length, 2, 'the pose photo and the frontal photo');
  assert.equal(flash() - before, 2, 'the flash was fired once for each photo');
  assert.equal(ticks(device).length, 1);
});

test('animations={false} leaves the decoration out but the ring still follows', async (t) => {
  const device = new Device(t, { actions: ['turn_left'], randomize: false, animations: false });
  assert.equal(flashes(device).length, 0);
  device.settle();
  device.hold({}, 700);
  device.frame({ yaw: 9 });
  assert.ok(Math.abs(ringValue(device) - 0.25) < 0.01);
  await device.run();
  assert.equal(device.completed.length, 1);
  assert.equal(ticks(device).length, 1, 'the result is still shown');
});

test('the coach can be turned off, and is left out on short screens', async (t) => {
  const hidden = new Device(t, { showCoach: false });
  assert.equal(coachNode(hidden), undefined);

  setup({ window: { width: 360, height: 560 } });
  const small = new Device(t, {});
  assert.equal(coachNode(small), undefined);
  await small.run();
  assert.equal(small.completed.length, 1, 'the scan itself is unaffected');
});
