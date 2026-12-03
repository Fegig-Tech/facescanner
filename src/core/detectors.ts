import type { FaceObservation, Guidance, LivenessAction, Thresholds, Timing } from './types';

/**
 * Every detector looks for a CHANGE, never a single frame that happens to
 * match. A still image of someone smiling, with their eyes shut or with their
 * head turned therefore passes nothing on its own.
 */

export interface DetectorContext {
  thresholds: Thresholds;
  timing: Timing;
  /** The pitch this user naturally holds while facing the camera. */
  basePitch: number;
  /** The most open this user's eyes have read so far; 0 while unknown. */
  eyeBaseline: number;
  /** The least this user has been smiling since the action was asked for (smoothed); 1 while unknown. */
  smileFloor: number;
  /** A photo will be taken at the pose, so it has to be held. */
  hold: boolean;
}

export interface DetectorVerdict {
  passed: boolean;
  /** Something more useful to say than the plain instruction, if any. */
  hint: Guidance | null;
  /** How far along the action is, 0..1, for animation. It has no say in whether the action passes. */
  progress: number;
}

export interface Detector {
  update(face: FaceObservation, now: number, ctx: DetectorContext): DetectorVerdict;
}

const PENDING: DetectorVerdict = { passed: false, hint: null, progress: 0 };
const PASSED: DetectorVerdict = { passed: true, hint: null, progress: 1 };
const hint = (guidance: Guidance, progress = 0): DetectorVerdict => ({ passed: false, hint: guidance, progress });
const pending = (progress: number): DetectorVerdict => ({ passed: false, hint: null, progress: unit(progress) });

/** Clamped to 0..1; anything that is not a number counts as 0. */
function unit(value: number): number {
  return value >= 0 ? Math.min(1, value) : 0;
}

/** How far a held pose may drift, in degrees, before the hold starts again. */
const HOLD_DRIFT = 6;
/** A smile has to be held this long, over at least this many frames. One frame can be noise. */
const SMILE_HOLD_MS = 150;
const SMILE_FRAMES = 2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Eye and smile probabilities are only trustworthy while the face is roughly towards the camera. */
export function canClassify(face: FaceObservation, thresholds: Thresholds, basePitch: number): boolean {
  return (
    Math.abs(face.yaw) <= thresholds.classifyMaxAngle &&
    Math.abs(face.pitch - basePitch) <= thresholds.classifyMaxAngle
  );
}

/**
 * Open / closed cut-offs for this user.
 *
 * Detectors read some people's open eyes well below 1 (glasses, narrower eyes,
 * strong backlight). Fixed cut-offs would make "blink" impossible for them, so
 * both are scaled down from the user's own baseline, within safe bounds.
 */
export function eyeCutoffs(thresholds: Thresholds, eyeBaseline: number): { open: number; closed: number } {
  if (eyeBaseline <= 0) return { open: thresholds.eyeOpen, closed: thresholds.eyeClosed };
  return {
    open: clamp(eyeBaseline * 0.75, 0.35, thresholds.eyeOpen),
    closed: Math.min(thresholds.eyeClosed, eyeBaseline * 0.5),
  };
}

/** open -> closed -> open again. */
function blinkDetector(): Detector {
  let stage: 'open' | 'closed' | 'reopen' = 'open';
  return {
    update(face, _now, ctx) {
      const left = face.leftEyeOpen;
      const right = face.rightEyeOpen;
      if (left === undefined || right === undefined) return PENDING;
      if (!canClassify(face, ctx.thresholds, ctx.basePitch)) return PENDING;
      const cut = eyeCutoffs(ctx.thresholds, ctx.eyeBaseline);
      // Both comparisons are false for NaN, so a bad reading is neither open nor closed.
      const bothOpen = Math.min(left, right) >= cut.open;
      const closed = (left + right) / 2 <= cut.closed;
      if (stage === 'open') {
        if (bothOpen) stage = 'closed';
        return PENDING;
      }
      if (stage === 'closed') {
        if (closed) stage = 'reopen';
        // Rises as the eyes close: fully open is 0, at the "closed" cut-off it is 0.6.
        const span = cut.open - cut.closed;
        const closing = span > 0 ? (cut.open - (left + right) / 2) / span : 0;
        return pending(stage === 'reopen' ? 0.6 : 0.6 * unit(closing));
      }
      if (bothOpen) return PASSED;
      return pending(0.6);
    },
  };
}

/** A neutral face since the smile was asked for, then a smile that is held. */
function smileDetector(): Detector {
  let since = -1;
  let frames = 0;
  const waiting = (verdict: DetectorVerdict): DetectorVerdict => {
    since = -1;
    frames = 0;
    return verdict;
  };
  return {
    update(face, now, ctx) {
      const smile = face.smile;
      if (smile === undefined || !canClassify(face, ctx.thresholds, ctx.basePitch)) return waiting(PENDING);
      // Written so that anything that is not clearly a smile (NaN included) counts as no smile.
      if (!(smile >= ctx.thresholds.smile)) {
        // Rises from this user's resting face towards the smile cut-off.
        const floor = Math.min(ctx.smileFloor, ctx.thresholds.smileNeutral);
        const span = ctx.thresholds.smile - floor;
        return waiting(pending(span > 0 ? 0.8 * unit((smile - floor) / span) : 0));
      }
      // Smiling since before it was asked for: there is no change to observe yet.
      if (!(ctx.smileFloor <= ctx.thresholds.smileNeutral)) return waiting(hint('relax_face'));
      if (since < 0) since = now;
      frames += 1;
      return frames >= SMILE_FRAMES && now - since >= SMILE_HOLD_MS ? PASSED : pending(0.9);
    },
  };
}

/**
 * Start near the centre, then move far enough the requested way. When a photo
 * is wanted the pose must also be held steady for `poseHoldMs`.
 */
function axisDetector(axis: 'yaw' | 'pitch', direction: 1 | -1): Detector {
  let centred = false;
  let holdSince = -1;
  let holdAt = 0;
  return {
    update(face, now, ctx) {
      const t = ctx.thresholds;
      const value = axis === 'yaw' ? face.yaw : face.pitch - ctx.basePitch;
      const centreMax = axis === 'yaw' ? t.turnCenterYaw : t.lookCenterPitch;
      const target = axis === 'yaw' ? t.turnYaw : t.lookPitch;

      if (!centred) {
        if (Math.abs(value) > centreMax) return hint('look_straight');
        centred = true;
        return PENDING;
      }

      const travelled = value * direction;
      // When the pose has to be held, turning far enough fills most of the way and holding fills the rest.
      const reach = ctx.hold ? 0.8 : 1;
      if (travelled >= target) {
        if (!ctx.hold) return PASSED;
        if (holdSince < 0 || Math.abs(value - holdAt) > HOLD_DRIFT) {
          holdSince = now;
          holdAt = value;
        }
        const held = ctx.timing.poseHoldMs > 0 ? (now - holdSince) / ctx.timing.poseHoldMs : 1;
        return held >= 1 ? PASSED : hint('hold_pose', reach + (1 - reach) * unit(held));
      }
      holdSince = -1;
      return travelled <= -target ? hint('turn_other_way') : pending(target > 0 ? reach * (travelled / target) : 0);
    },
  };
}

/** The head travels down or up by `nodAmplitude` and comes back by `nodReturn` of that. */
function nodDetector(): Detector {
  let origin: number | null = null;
  let peak = 0;
  return {
    update(face, _now, ctx) {
      // Pitch readings swing when the head is turned well away; skip those frames.
      if (Math.abs(face.yaw) > ctx.thresholds.classifyMaxAngle) return PENDING;
      if (origin === null) {
        origin = face.pitch;
        return PENDING;
      }
      const offset = face.pitch - origin;
      if (Math.abs(offset) > Math.abs(peak)) peak = offset;
      const travelled = Math.abs(peak);
      const amplitude = ctx.thresholds.nodAmplitude;
      const comeBack = travelled * ctx.thresholds.nodReturn;
      if (travelled >= amplitude && Math.abs(peak - offset) >= comeBack) return PASSED;
      // Going far enough is the first half, coming back the second.
      const out = amplitude > 0 ? unit(travelled / amplitude) : 1;
      const back = out >= 1 && comeBack > 0 ? unit(Math.abs(peak - offset) / comeBack) : 0;
      return pending(0.5 * out + 0.5 * back);
    },
  };
}

export function createDetector(action: LivenessAction): Detector {
  switch (action) {
    case 'blink':
      return blinkDetector();
    case 'smile':
      return smileDetector();
    case 'turn_left':
      return axisDetector('yaw', 1);
    case 'turn_right':
      return axisDetector('yaw', -1);
    case 'look_up':
      return axisDetector('pitch', 1);
    case 'look_down':
      return axisDetector('pitch', -1);
    case 'nod':
      return nodDetector();
  }
}
