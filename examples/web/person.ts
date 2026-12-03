/**
 * A drawn "person" for trying the scanner without a camera.
 *
 * It stands in for both halves of a real setup: a camera stream (a canvas with
 * an illustrated face on it) and a face detector (the readings that face would
 * give). It reads what the scanner is asking for and does it, the way a real
 * person would: steps into view a little too far away, comes closer, then
 * turns, nods, blinks and smiles on request.
 */
import type { FaceObservation, LivenessAction, ScanSnapshot, WebFaceDetector } from '../../src/web';

const WIDTH = 640;
const HEIGHT = 480;

/** Face width as a share of the frame's width: too far for the scanner, and well framed. */
const FAR = 0.2;
const NEAR = 0.4;
/** Height of the detector's face box, relative to its width times the frame's width. */
const BOX_RATIO = 0.975;

/** When the person steps in, and when they start coming closer, in ms after the scanner first looks. */
const ENTER_AT = 700;
const APPROACH_AT = 2000;
/** How long the person takes to read an instruction before doing it. */
const REACTION_MS = 800;

interface Pose {
  /** 0 not in view, 1 in view. */
  presence: number;
  /** Face width as a share of the frame's width. */
  size: number;
  /** Degrees; positive is the person's own left. */
  yaw: number;
  /** Degrees; positive is up. */
  pitch: number;
  /** 0 shut, 1 open. */
  eyes: number;
  /** 0 neutral, 1 a full smile. */
  smile: number;
}

export interface SimulatedPerson {
  stream: MediaStream;
  detector: WebFaceDetector;
  /** Stop drawing. The stream ends with it. */
  stop(): void;
}

const SKIN = '#c98d68';
const SKIN_SHADE = '#b57a56';
const HAIR = '#2a1c15';
const INK = '#22160f';
const SHIRT = '#2f6fed';
const SHIRT_SHADE = '#2559c4';

/** `getSnapshot` returns what the scanner is showing, or null while there is no scanner yet. */
export function createSimulatedPerson(getSnapshot: () => ScanSnapshot | null): SimulatedPerson {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;

  const pose: Pose = { presence: 0, size: FAR, yaw: 0, pitch: 0, eyes: 1, smile: 0 };
  /** When the scanner first looked at the camera. The person steps in after that, not before. */
  let started: number | null = null;
  let last = performance.now();
  let action: LivenessAction | null = null;
  let since = 0;
  let stopped = false;

  /** Where the person is heading at `now`: in view or not, how close, and what their face is doing. */
  function target(now: number): Pose {
    const age = started === null ? -1 : now - started;
    const wanted: Pose = { presence: age >= ENTER_AT ? 1 : 0, size: age >= APPROACH_AT ? NEAR : FAR, yaw: 0, pitch: 0, eyes: 1, smile: 0 };

    const snapshot = getSnapshot();
    if (!snapshot) return wanted;
    const asking = snapshot.status === 'challenge' && snapshot.guidance !== 'action_passed' ? snapshot.action : null;
    // While a photo of a pose is being taken, keep the pose.
    const holding = snapshot.status === 'capturing' && snapshot.action !== null;
    if (asking !== action && !holding) {
      action = asking;
      since = now;
    }
    if (!action) return wanted;

    const t = now - since - REACTION_MS;
    if (t < 0) return wanted;
    if (action === 'blink') wanted.eyes = t < 220 ? 0 : 1;
    else if (action === 'smile') wanted.smile = 1;
    else if (action === 'turn_left') wanted.yaw = 27;
    else if (action === 'turn_right') wanted.yaw = -27;
    else if (action === 'look_up') wanted.pitch = 20;
    else if (action === 'look_down') wanted.pitch = -20;
    else if (action === 'nod') wanted.pitch = t < 320 ? -17 : 0;
    return wanted;
  }

  /** Move the pose towards its target. Each part has its own pace: eyelids are quick, a head is not. */
  function advance(now: number): void {
    const elapsed = Math.min(100, now - last);
    last = now;
    const wanted = target(now);
    const ease = (key: keyof Pose, halfLifeMs: number) => {
      pose[key] += (wanted[key] - pose[key]) * (1 - Math.pow(0.5, elapsed / halfLifeMs));
    };
    ease('presence', 90);
    ease('size', 170);
    ease('yaw', 75);
    ease('pitch', 60);
    ease('eyes', 22);
    ease('smile', 80);
  }

  function drawRoom(): void {
    const wall = context.createLinearGradient(0, 0, 0, HEIGHT);
    wall.addColorStop(0, '#dfe5ec');
    wall.addColorStop(1, '#c3ccd6');
    context.fillStyle = wall;
    context.fillRect(0, 0, WIDTH, HEIGHT);
    // A soft patch of daylight, so the wall is not a flat fill.
    const glow = context.createRadialGradient(WIDTH * 0.62, HEIGHT * 0.28, 10, WIDTH * 0.62, HEIGHT * 0.28, 300);
    glow.addColorStop(0, 'rgba(255,255,255,0.55)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, WIDTH, HEIGHT);
  }

  function ellipse(x: number, y: number, rx: number, ry: number, fill: string): void {
    context.beginPath();
    context.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
    context.fillStyle = fill;
    context.fill();
  }

  function drawPerson(): void {
    if (pose.presence < 0.01) return;
    /** Face width in pixels; every other measurement is a share of it. */
    const s = pose.size * WIDTH;
    const cx = WIDTH / 2;
    const cy = HEIGHT / 2;
    const turn = Math.sin((pose.yaw * Math.PI) / 180);
    const tilt = Math.sin((pose.pitch * Math.PI) / 180);
    const rx = s * 0.45 * (1 - 0.07 * Math.abs(turn));
    const ry = s * 0.58;
    // The camera's own picture is not mirrored: turning to your own left moves
    // your nose towards the picture's right. The scanner mirrors the preview.
    const fx = cx + turn * rx * 0.62;
    const fy = cy + s * 0.03 - tilt * ry * 0.42;

    context.save();
    context.globalAlpha = Math.min(1, pose.presence);
    context.lineCap = 'round';
    context.lineJoin = 'round';

    // Shoulders and neck.
    ellipse(cx, cy + ry + s * 0.92, s * 1.22, s * 0.74, SHIRT);
    ellipse(cx, cy + ry + s * 1.02, s * 0.98, s * 0.6, SHIRT_SHADE);
    context.fillStyle = SKIN_SHADE;
    context.fillRect(cx - s * 0.19, cy + ry * 0.55, s * 0.38, s * 0.5);
    ellipse(cx, cy + ry * 0.55 + s * 0.5, s * 0.19, s * 0.09, SKIN_SHADE);

    // Ears slide the other way from the nose, so the far one tucks behind the head.
    const earY = cy + s * 0.04 - tilt * ry * 0.12;
    ellipse(cx - rx * (0.99 + turn * 0.16), earY, s * 0.07, s * 0.11, SKIN_SHADE);
    ellipse(cx + rx * (0.99 - turn * 0.16), earY, s * 0.07, s * 0.11, SKIN_SHADE);

    // Hair behind the head, then the head.
    ellipse(cx, cy - ry * 0.14, rx * 1.09, ry * 1.0, HAIR);
    ellipse(cx, cy, rx, ry, SKIN);

    // Fringe: the part of the hair in front of the forehead, cut off along a curve.
    context.save();
    context.beginPath();
    context.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    context.clip();
    const hairline = cy - ry * 0.5 - tilt * ry * 0.2;
    context.beginPath();
    context.moveTo(cx - rx * 1.2, cy - ry * 1.2);
    context.lineTo(cx + rx * 1.2, cy - ry * 1.2);
    context.lineTo(cx + rx * 1.2, hairline + ry * 0.2);
    context.quadraticCurveTo(fx + rx * 0.2, hairline - ry * 0.16, cx - rx * 1.2, hairline + ry * 0.26);
    context.closePath();
    context.fillStyle = HAIR;
    context.fill();

    // Cheeks warm up with the smile.
    if (pose.smile > 0.05) {
      context.globalAlpha = Math.min(1, pose.presence) * 0.28 * pose.smile;
      ellipse(fx - s * 0.24, fy + s * 0.16, s * 0.09, s * 0.06, '#e2603f');
      ellipse(fx + s * 0.24, fy + s * 0.16, s * 0.09, s * 0.06, '#e2603f');
      context.globalAlpha = Math.min(1, pose.presence);
    }

    // Eyes and brows. The eye on the far side of a turn looks narrower.
    const eyeY = fy - s * 0.07;
    for (const side of [-1, 1]) {
      const narrow = 1 - 0.22 * Math.max(0, side * turn);
      const ex = fx + side * s * 0.19 * (1 - 0.1 * Math.abs(turn));
      const open = Math.max(0, Math.min(1, pose.eyes)) * (1 - 0.18 * pose.smile);
      context.strokeStyle = INK;
      context.lineWidth = Math.max(1.5, s * 0.022);
      context.beginPath();
      context.moveTo(ex - s * 0.085 * narrow, eyeY - s * 0.115 - s * 0.012 * pose.smile);
      context.quadraticCurveTo(ex, eyeY - s * 0.15 - s * 0.012 * pose.smile, ex + s * 0.085 * narrow, eyeY - s * 0.115 - s * 0.012 * pose.smile);
      context.stroke();
      if (open < 0.2) {
        // Shut: a lash line.
        context.beginPath();
        context.moveTo(ex - s * 0.075 * narrow, eyeY);
        context.quadraticCurveTo(ex, eyeY + s * 0.035, ex + s * 0.075 * narrow, eyeY);
        context.stroke();
      } else {
        context.save();
        context.beginPath();
        context.ellipse(ex, eyeY, s * 0.078 * narrow, s * 0.052 * open, 0, 0, Math.PI * 2);
        context.fillStyle = '#fbfaf7';
        context.fill();
        context.clip();
        ellipse(ex + turn * s * 0.012, eyeY - tilt * s * 0.01, s * 0.04 * narrow, s * 0.04, '#3b2417');
        ellipse(ex + turn * s * 0.012, eyeY - tilt * s * 0.01, s * 0.018 * narrow, s * 0.018, '#0d0806');
        context.restore();
      }
    }

    // Nose: it travels further than the eyes do, which is most of what makes a turn read as a turn.
    const nx = fx + turn * s * 0.07;
    const ny = fy + s * 0.1 - tilt * s * 0.03;
    context.strokeStyle = SKIN_SHADE;
    context.lineWidth = Math.max(1.5, s * 0.026);
    context.beginPath();
    context.moveTo(nx - s * 0.045, ny);
    context.quadraticCurveTo(nx, ny + s * 0.045, nx + s * 0.045, ny);
    context.stroke();

    // Mouth: a line at rest, a crescent of teeth for a real smile.
    const mx = fx + turn * s * 0.02;
    const my = fy + s * 0.27 - tilt * s * 0.02;
    const half = s * (0.11 + 0.065 * pose.smile);
    const lift = s * 0.035 * pose.smile;
    const depth = s * (0.018 + 0.1 * pose.smile);
    context.strokeStyle = INK;
    context.lineWidth = Math.max(1.5, s * 0.022);
    context.beginPath();
    context.moveTo(mx - half, my - lift);
    context.quadraticCurveTo(mx, my + depth, mx + half, my - lift);
    if (pose.smile > 0.4) {
      context.quadraticCurveTo(mx, my + depth * 0.22, mx - half, my - lift);
      context.closePath();
      context.fillStyle = '#fbfaf7';
      context.fill();
    }
    context.stroke();

    context.restore();
    context.restore();
  }

  function paint(): void {
    if (stopped) return;
    advance(performance.now());
    drawRoom();
    drawPerson();
    requestAnimationFrame(paint);
  }
  paint();

  const stream = canvas.captureStream(30);

  return {
    stream,
    detector: {
      detect() {
        if (started === null) started = performance.now();
        if (pose.presence < 0.5) return [];
        const width = pose.size;
        const height = (pose.size * BOX_RATIO * WIDTH) / HEIGHT;
        const face: FaceObservation = {
          bounds: { x: 0.5 - width / 2, y: 0.5 - height / 2, width, height },
          yaw: pose.yaw,
          pitch: pose.pitch,
          roll: 0,
          leftEyeOpen: 0.03 + 0.93 * pose.eyes,
          rightEyeOpen: 0.03 + 0.93 * pose.eyes,
          smile: 0.05 + 0.88 * pose.smile,
        };
        return [face];
      },
      close() {},
    },
    stop() {
      stopped = true;
      for (const track of stream.getTracks()) track.stop();
    },
  };
}
