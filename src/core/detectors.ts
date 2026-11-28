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
}

export interface Detector {
  update(face: FaceObservation, now: number, ctx: DetectorContext): DetectorVerdict;
}

const PENDING: DetectorVerdict = { passed: false, hint: null };
const PASSED: DetectorVerdict = { passed: true, hint: null };
const hint = (guidance: Guidance): DetectorVerdict => ({ passed: false, hint: guidance });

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
      } else if (stage === 'closed') {
        if (closed) stage = 'reopen';
      } else if (bothOpen) {
        return PASSED;
      }
      return PENDING;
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
      if (!(smile >= ctx.thresholds.smile)) return waiting(PENDING);
      // Smiling since before it was asked for: there is no change to observe yet.
      if (!(ctx.smileFloor <= ctx.thresholds.smileNeutral)) return waiting(hint('relax_face'));
      if (since < 0) since = now;
      frames += 1;
      return frames >= SMILE_FRAMES && now - since >= SMILE_HOLD_MS ? PASSED : PENDING;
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
      if (travelled >= target) {
        if (!ctx.hold) return PASSED;
        if (holdSince < 0 || Math.abs(value - holdAt) > HOLD_DRIFT) {
          holdSince = now;
          holdAt = value;
        }
        return now - holdSince >= ctx.timing.poseHoldMs ? PASSED : hint('hold_pose');
      }
      holdSince = -1;
      return travelled <= -target ? hint('turn_other_way') : PENDING;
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
      if (travelled >= ctx.thresholds.nodAmplitude && Math.abs(peak - offset) >= travelled * ctx.thresholds.nodReturn) {
        return PASSED;
      }
      return PENDING;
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
