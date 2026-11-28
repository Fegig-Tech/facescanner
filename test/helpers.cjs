'use strict';

/**
 * A simulated camera + person for driving the scanner in tests.
 *
 * Time only advances through these classes, so every test is deterministic.
 * Frames arrive every 66 ms (about 15 fps).
 */

const { LivenessEngine } = require('../packages/react-native/dist/core/index.js');

const FRAME_MS = 66;

/** A well framed, neutral face unless overridden. Bounds are normalised to a 3:4 portrait frame. */
function makeFace(o = {}) {
  const width = o.width ?? 0.5;
  const height = o.height ?? width * 0.75;
  const cx = o.cx ?? 0.5;
  const cy = o.cy ?? 0.5;
  const face = {
    bounds: { x: cx - width / 2, y: cy - height / 2, width, height },
    yaw: o.yaw ?? 0,
    pitch: o.pitch ?? 0,
    roll: o.roll ?? 0,
  };
  const trackingId = 'trackingId' in o ? o.trackingId : 1;
  if (trackingId !== undefined) face.trackingId = trackingId;
  const eyes = 'eyes' in o ? o.eyes : 0.95;
  if (eyes !== undefined) {
    face.leftEyeOpen = eyes;
    face.rightEyeOpen = eyes;
  }
  const smile = 'smile' in o ? o.smile : 0.05;
  if (smile !== undefined) face.smile = smile;
  return face;
}

/**
 * How a person moves, independent of what consumes the frames. Subclasses
 * provide `tick()` (advance one frame of time) and `send(faces)`.
 */
class Person {
  /**
   * @param base traits of this simulated person, merged into every frame
   *             (e.g. `{ eyes: 0.5 }` for someone whose open eyes read low)
   */
  constructor(base = {}) {
    this.base = base;
    this.last = {};
  }

  /** One frame. `null` = no face; an array = those exact faces; an object = this person with overrides. */
  frame(overrides = {}) {
    this.tick();
    let faces;
    if (overrides === null) faces = [];
    else if (Array.isArray(overrides)) faces = overrides;
    else {
      this.last = overrides;
      faces = [makeFace({ ...this.base, ...overrides })];
    }
    return this.send(faces);
  }

  /** The same frame repeated for `ms`. */
  hold(overrides, ms) {
    let out;
    for (let i = 0; i < Math.ceil(ms / FRAME_MS); i += 1) out = this.frame(overrides);
    return out;
  }

  /** Move one angle smoothly from `from` to `to` over `ms`. */
  ramp(key, from, to, ms) {
    const frames = Math.max(1, Math.ceil(ms / FRAME_MS));
    for (let i = 1; i <= frames; i += 1) this.frame({ [key]: from + ((to - from) * i) / frames });
  }

  turn(key, peak) {
    const rest = this.base[key] ?? 0;
    this.hold({}, 500);
    this.ramp(key, rest, rest + peak, 300);
    this.hold({ [key]: rest + peak }, 600);
  }

  /** Perform an action the way a real person would. */
  perform(action) {
    switch (action) {
      case 'blink':
        this.hold({}, 500);
        this.hold({ eyes: this.base.closedEyes ?? 0.05 }, 200);
        this.hold({}, 200);
        break;
      case 'smile':
        this.hold({}, 500);
        this.hold({ smile: 0.92 }, 300);
        this.hold({}, 100);
        break;
      case 'turn_left':
        this.turn('yaw', 26);
        break;
      case 'turn_right':
        this.turn('yaw', -26);
        break;
      case 'look_up':
        this.turn('pitch', 20);
        break;
      case 'look_down':
        this.turn('pitch', -20);
        break;
      case 'nod': {
        const rest = this.base.pitch ?? 0;
        this.hold({}, 500);
        this.ramp('pitch', rest, rest - 16, 250);
        this.ramp('pitch', rest - 16, rest, 250);
        break;
      }
      default:
        throw new Error(`unknown action ${action}`);
    }
  }
}

/** A person in front of the engine directly. */
class Sim extends Person {
  constructor(config, base = {}) {
    super(base);
    this.engine = new LivenessEngine(config);
    this.now = 1_700_000_000_000;
    this.events = [];
    this.captures = [];
    this.engine.on((event) => {
      this.events.push(event);
      if (event.type === 'capture_requested') this.captures.push(event.request);
    });
  }

  tick() {
    this.now += FRAME_MS;
  }

  send(faces) {
    return this.engine.process(faces, this.now);
  }

  get snap() {
    return this.engine.getSnapshot();
  }

  types() {
    return this.events.map((e) => e.type);
  }

  count(type) {
    return this.events.filter((e) => e.type === type).length;
  }

  /** Time passes with no frames at all (camera paused). */
  wait(ms) {
    this.now += ms;
  }

  /** Get past positioning with a neutral face. */
  settle() {
    for (let i = 0; i < 60 && this.snap.status === 'positioning'; i += 1) this.frame({});
    return this.snap;
  }

  /**
   * A cooperative person runs the whole flow. `onCapture(request)` decides
   * whether each photo "succeeds" (default: always).
   */
  run({ maxIterations = 400, onCapture } = {}) {
    for (let i = 0; i < maxIterations; i += 1) {
      const snapshot = this.snap;
      if (snapshot.status === 'completed' || snapshot.status === 'failed') return snapshot;
      if (snapshot.status === 'capturing') {
        const request = this.engine.getPendingCapture();
        this.hold(this.last, 200);
        const ok = onCapture ? onCapture(request) : true;
        this.engine.resolveCapture(request.id, ok, this.now);
      } else if (snapshot.status === 'challenge' && snapshot.guidance !== 'action_passed') {
        this.perform(snapshot.action);
      } else {
        this.hold({}, 100);
      }
    }
    throw new Error(`simulation did not finish; last snapshot ${JSON.stringify(this.snap)}`);
  }
}

module.exports = { FRAME_MS, Person, Sim, makeFace };
