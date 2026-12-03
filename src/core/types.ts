/**
 * Public types of the platform-independent core.
 *
 * Nothing in `src/core` imports React, React Native or the DOM. The same engine
 * drives the React Native scanner (ML Kit) and the web scanner (MediaPipe).
 */

/** What the scan is for. Each mode is a preset of steps; every preset can be overridden. */
export type ScanMode =
  /** Register a face: guided captures from several directions plus liveness gestures. */
  | 'enroll'
  /** Quick re-check of an already enrolled user: one random gesture and a frontal capture. */
  | 'authenticate'
  /** Prove a live person is present: a few random gestures and a frontal capture. */
  | 'liveness';

/** A thing the user is asked to do. */
export type LivenessAction =
  | 'blink'
  | 'smile'
  | 'turn_left'
  | 'turn_right'
  | 'look_up'
  | 'look_down'
  | 'nod';

/** Rectangle in the upright camera frame. Every value is a fraction (0..1) of the frame's width or height. */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * One face in one frame, normalised so the engine never sees a platform quirk.
 * Adapters (`fromMLKitFace`, `fromMediaPipe`) are responsible for producing this.
 */
export interface FaceObservation {
  bounds: Bounds;
  /** Degrees. Positive means the user has turned towards THEIR OWN left. */
  yaw: number;
  /** Degrees. Positive means the user is looking up. */
  pitch: number;
  /** Degrees. Head tilt towards a shoulder. Only the magnitude is used. */
  roll: number;
  /** Probability 0..1 that the eye is open. Leave undefined when the detector could not tell. */
  leftEyeOpen?: number;
  rightEyeOpen?: number;
  /** Probability 0..1 that the user is smiling. Leave undefined when the detector could not tell. */
  smile?: number;
  /** Stable id of this face across frames, when the detector tracks faces. */
  trackingId?: number;
}

export type ScanStatus =
  /** Waiting for one well framed, steady face. */
  | 'positioning'
  /** An action is being requested from the user. */
  | 'challenge'
  /** The host is taking a photo; the user should hold the pose. */
  | 'capturing'
  /** All actions passed; waiting for a neutral frontal pose for the final photo. */
  | 'finalizing'
  | 'completed'
  | 'failed';

/** What to tell the user right now. Map these to text with `resolveStrings` or your own copy. */
export type Guidance =
  | 'no_face'
  | 'multiple_faces'
  | 'center_face'
  | 'move_closer'
  | 'move_back'
  | 'too_dark'
  | 'too_bright'
  | 'look_straight'
  | 'hold_still'
  | 'perform_action'
  | 'turn_other_way'
  | 'relax_face'
  | 'hold_pose'
  | 'action_passed'
  | 'capturing'
  | 'completed'
  | 'failed';

export type FailureReason =
  /** Too many actions ran out of time. */
  | 'timeout'
  /** The session had to start over too many times: the face left the frame, was swapped, or the camera went quiet. */
  | 'face_lost'
  /** The final photo could not be taken. */
  | 'capture_failed'
  /** The session's time budget ran out. */
  | 'session_expired';

export type RestartReason = 'face_lost' | 'face_changed' | 'interrupted';

/**
 * Everything a UI needs to render, and nothing that changes every frame.
 * The engine returns the SAME object while nothing changed, so it is safe to
 * hand straight to `setState`.
 */
export interface ScanSnapshot {
  status: ScanStatus;
  guidance: Guidance;
  /** The action being requested, or the action a photo is being taken for. */
  action: LivenessAction | null;
  /** Index of the current step, 0-based. */
  stepIndex: number;
  /** Number of actions in this session. */
  stepCount: number;
  completedSteps: number;
  /** Overall progress 0..1, counting the final capture as one step when enabled. */
  progress: number;
  faceDetected: boolean;
  /** True while the face is framed well enough for the flow to advance. */
  faceAligned: boolean;
  failure: FailureReason | null;
}

/**
 * Readings that change on every frame, for animation: a ring that fills as the
 * head turns, a frame that reacts to where the face is. They are kept out of
 * the snapshot so that rendering is not triggered thirty times a second; read
 * them with `engine.getLive()` after feeding a frame.
 */
export interface LiveReading {
  /** A face is in view. When false every other field is 0. */
  face: boolean;
  /**
   * Where the face centre is relative to the oval: 0 at its centre, -1 at its
   * left or top edge, 1 at its right or bottom edge, as shown on screen.
   */
  offsetX: number;
  offsetY: number;
  /** Face width as a fraction of the oval's width. */
  size: number;
  /** Head angles in degrees, with the engine's conventions: yaw above 0 is the user's own left, pitch above 0 is up. */
  yaw: number;
  pitch: number;
  roll: number;
  /** How open the eyes are and how much the user is smiling, 0..1. 1 and 0 when the detector does not say. */
  eyesOpen: number;
  smile: number;
  /**
   * How far the user has got with the action being asked for, 0..1: it rises
   * as the head turns and falls if it turns back. 0 when no action is running.
   */
  actionProgress: number;
}

export type CaptureKind = 'action' | 'final';

export interface CaptureRequest {
  /** Pass this back to `engine.resolveCapture`. */
  id: number;
  kind: CaptureKind;
  /** The action the photo belongs to (`kind === 'action'`). */
  action: LivenessAction | null;
}

export type ScanEvent =
  | { type: 'started'; sessionId: string; steps: readonly LivenessAction[] }
  | { type: 'face_found' }
  | { type: 'face_lost' }
  | { type: 'step_started'; action: LivenessAction; index: number }
  | { type: 'step_passed'; action: LivenessAction; index: number; durationMs: number }
  | { type: 'step_timeout'; action: LivenessAction; index: number; timeouts: number }
  | { type: 'step_substituted'; from: LivenessAction; to: LivenessAction; index: number }
  | { type: 'capture_requested'; request: CaptureRequest }
  | { type: 'restarted'; reason: RestartReason; restarts: number }
  | { type: 'completed'; summary: ScanSummary }
  | { type: 'failed'; reason: FailureReason };

export type ScanEventListener = (event: ScanEvent) => void;

export interface StepResult {
  action: LivenessAction;
  /** Time from the instruction appearing to the action being detected. */
  durationMs: number;
  /** How many times this slot timed out before it passed. */
  timeouts: number;
  /** True when a photo was requested for this step and the host reported success. */
  captured: boolean;
}

/**
 * Facts about a finished session. Send this to your backend together with the
 * photos: the server, not the device, should make the final decision.
 */
export interface ScanSummary {
  sessionId: string;
  mode: ScanMode;
  /** Epoch milliseconds. */
  startedAt: number;
  completedAt: number;
  durationMs: number;
  steps: StepResult[];
  /** Actions that ran out of time during the session. */
  timeouts: number;
  /** Times the session started over because the face was lost or changed. */
  restarts: number;
  /** Actions swapped for another one after a timeout. */
  substitutions: number;
  /** Scene brightness when the session finished (mean luminance 0..1), or null when the platform could not measure it. */
  brightness: number | null;
  /**
   * 0..1 summary of how cleanly the flow went (1 = no timeouts, restarts or
   * substitutions). A convenience for dashboards and risk rules. It is NOT a
   * spoof probability.
   */
  score: number;
  sdkVersion: string;
}

/** What the scanner attaches to every photo it hands back. */
export interface PhotoMeta {
  kind: CaptureKind;
  /** The action the photo was taken for, or null for the final frontal photo. */
  action: LivenessAction | null;
  /** Epoch milliseconds. */
  capturedAt: number;
}

/** A platform photo (file on native, blob on web) plus what it shows. */
export type ScanPhoto<TPhoto> = TPhoto & PhotoMeta;

/** What `onComplete` receives: the session facts plus the photos. */
export interface ScanResult<TPhoto> extends ScanSummary {
  /** Every photo kept from the session, in the order taken. */
  photos: Array<ScanPhoto<TPhoto>>;
  /** The neutral frontal photo, or null when `finalCapture` is off. */
  selfie: ScanPhoto<TPhoto> | null;
}

export type ScanFailureReason =
  | FailureReason
  /** Your `verify` callback returned false. */
  | 'rejected'
  /** Your `verify` callback threw. */
  | 'verify_error';

export interface ScanFailure {
  reason: ScanFailureReason;
  sessionId: string;
  message?: string;
}

export interface Thresholds {
  /** Face width as a fraction of the oval's width. Below this: "move closer". */
  minFaceWidth: number;
  /** Above this: "move back". */
  maxFaceWidth: number;
  /** How far the face centre may sit from the oval's centre, as a fraction of the oval's width (sideways) and height (up/down). */
  centerTolerance: number;
  /** Mean luminance (0..1) below which the scene is too dark to continue. */
  minBrightness: number;
  /** Mean luminance (0..1) above which the scene is washed out. */
  maxBrightness: number;
  /** Max |yaw| in degrees counted as facing the camera. */
  frontalYaw: number;
  /** Max pitch deviation in degrees (from the user's own baseline) counted as facing the camera. */
  frontalPitch: number;
  /** Max |roll| in degrees for the final photo. */
  frontalRoll: number;
  /** Eye-open probability at or above which an eye counts as open. Adapts downwards per user. */
  eyeOpen: number;
  /** Eye-open probability at or below which an eye counts as closed. */
  eyeClosed: number;
  /** Smile probability at or above which the user counts as smiling. */
  smile: number;
  /** Smile probability at or below which the face counts as neutral. */
  smileNeutral: number;
  /** Degrees of yaw needed for a turn. */
  turnYaw: number;
  /** Max |yaw| counted as "back at centre" before a turn starts. */
  turnCenterYaw: number;
  /** Degrees of pitch (from baseline) needed for look up / look down. */
  lookPitch: number;
  /** Max pitch deviation counted as "back at centre" before look up / look down starts. */
  lookCenterPitch: number;
  /** Degrees of pitch travel needed for a nod. */
  nodAmplitude: number;
  /** Fraction of the nod travel the head must come back by. */
  nodReturn: number;
  /** Eye and smile readings are ignored beyond this |yaw| or pitch deviation; they are unreliable there. */
  classifyMaxAngle: number;
  /** A second face at least this fraction of the main face's width blocks the flow. */
  secondaryFaceRatio: number;
  /** A jump of the face centre larger than this (fraction of frame) between frames counts as a different face. */
  maxFaceJump: number;
}

export interface Timing {
  /** The face must stay well framed this long before the first action. */
  steadyMs: number;
  /** Grace period after an instruction appears before the action can be detected. */
  minActionMs: number;
  /** Pause showing "done" between actions. */
  stepCooldownMs: number;
  /** How long a pose must be held before its photo is taken. */
  poseHoldMs: number;
  /** How long the neutral pose must be held before the final photo. */
  finalHoldMs: number;
  /** No face for this long counts as the face being lost. */
  faceLostMs: number;
  /** No frames at all for this long counts as an interruption. */
  maxFrameGapMs: number;
  /** Time allowed per action. */
  actionTimeoutMs: number;
  /** Total time allowed from the first action to completion. 0 disables the limit. */
  sessionTimeoutMs: number;
  /**
   * How long to keep asking for better light while a face is well framed. After
   * that the flow carries on in the light there is. 0 waits for good light
   * for as long as it takes.
   */
  lightPatienceMs: number;
}

export interface LivenessConfig {
  /** Default: 'liveness'. */
  mode?: ScanMode;
  /**
   * Exactly these actions, in this order: the simplest way to choose your own
   * poses. Each `mode` already has a sensible set, so this is only for when
   * you want a different one.
   *
   * ```tsx
   * <FaceScanner mode="enroll" sequence={['smile', 'turn_left', 'turn_right', 'look_up', 'look_down']} />
   * ```
   *
   * The straight-on ("neutral") photo is not listed: it is always taken at the
   * end unless `finalCapture` is false. A fixed order suits enrollment. For
   * authentication and liveness checks leave the order random (the default),
   * or have your server pick the sequence for each session, so that nobody can
   * prepare a recording that fits.
   *
   * Shorthand for `actions` with `randomize: false`; do not combine it with
   * `actions`, `actionCount`, `randomize: true` or `substituteOnTimeout`.
   */
  sequence?: LivenessAction[];
  /**
   * The actions to draw from. With `randomize: false` this is the exact
   * sequence, and it is never changed on the device (use that to run a
   * sequence issued by your server). Must not be empty.
   */
  actions?: LivenessAction[];
  /**
   * How many actions to ask for. Defaults to the mode preset, or to every
   * action when you pass `actions`. Must not exceed the number of different
   * actions available. 0 gives a framed photo with no action, which proves
   * nothing about liveness.
   */
  actionCount?: number;
  /** Shuffle and pick actions per session. Default true. */
  randomize?: boolean;
  /** Makes the random sequence reproducible. Mainly for tests and server-derived sequences. */
  seed?: string | number;
  /** Bind the result to your own session identifier (e.g. a server-issued nonce). */
  sessionId?: string;
  /** Which actions get a photo: none, pose actions (turn/look), or all. */
  captureActions?: 'none' | 'poses' | 'all';
  /** Take a neutral frontal photo at the end. Default true. */
  finalCapture?: boolean;
  /**
   * Height / width of the oval the user frames their face in. Default 1.3, the
   * shape the built-in scanners draw. Only change it if you draw your own.
   */
  previewAspect?: number;
  /**
   * After a timeout, ask for a different action of the same kind (another
   * expression, or another head movement) instead of repeating the same one.
   * Not available with `randomize: false`.
   */
  substituteOnTimeout?: boolean;
  /** The session fails when more than this many time limits are missed (actions, and the final frontal pose). */
  maxTimeouts?: number;
  /** The session fails when it has to start over more than this many times. */
  maxRestarts?: number;
  thresholds?: Partial<Thresholds>;
  timing?: Partial<Timing>;
}

/** `LivenessConfig` with every default filled in. */
export interface ResolvedConfig {
  mode: ScanMode;
  actions: LivenessAction[];
  actionCount: number;
  randomize: boolean;
  seed: string | number | undefined;
  sessionId: string | undefined;
  captureActions: 'none' | 'poses' | 'all';
  finalCapture: boolean;
  previewAspect: number;
  substituteOnTimeout: boolean;
  maxTimeouts: number;
  maxRestarts: number;
  thresholds: Thresholds;
  timing: Timing;
}
