import { actionKind, buildSteps, pickSubstitute, resolveConfig } from './config';
import { type Detector, canClassify, createDetector, eyeCutoffs } from './detectors';
import {
  DEFAULT_FRAME_ASPECT,
  type Placement,
  cleanFace,
  isUsableFace,
  measure,
  pickPrimary,
  placementIssue,
} from './geometry';
import { type Rng, createRng, createSessionId } from './random';
import type {
  CaptureKind,
  CaptureRequest,
  FaceObservation,
  FailureReason,
  Guidance,
  LivenessAction,
  LiveReading,
  LivenessConfig,
  ResolvedConfig,
  RestartReason,
  ScanEvent,
  ScanEventListener,
  ScanSnapshot,
  ScanStatus,
  ScanSummary,
  StepResult,
} from './types';
import { SDK_VERSION } from './version';

/** Looser limits once the face is aligned, so guidance does not flicker at the edge. */
const ALIGNED_SLACK = 1.3;
/** Looser limits during an action: the face box shifts and shrinks as the head turns. */
const CHALLENGE_SLACK = 1.6;
/** Pitch allowed before the user's own baseline is known. Phones are often held low. */
const START_MAX_PITCH = 25;
/** Detectors drop single frames during fast movement; shorter gaps than this are ignored. */
const FLICKER_MS = 350;
const MAX_FINAL_CAPTURE_FAILURES = 3;
/** Smoothing for eye and smile readings so one noisy frame cannot set a baseline. */
const READING_SMOOTHING = 0.3;
/** Smoothing for brightness samples, and the margin a reading must clear to leave "too dark" / "too bright". */
const LIGHT_SMOOTHING = 0.5;
const LIGHT_MARGIN = 0.03;

const SNAPSHOT_KEYS: ReadonlyArray<keyof ScanSnapshot> = [
  'status',
  'guidance',
  'action',
  'stepIndex',
  'stepCount',
  'completedSteps',
  'progress',
  'faceDetected',
  'faceAligned',
  'failure',
];

interface SeenFace {
  cx: number;
  cy: number;
  width: number;
  at: number;
  trackingId: number | undefined;
}

const NO_FACE: LiveReading = Object.freeze({
  face: false,
  offsetX: 0,
  offsetY: 0,
  size: 0,
  yaw: 0,
  pitch: 0,
  roll: 0,
  eyesOpen: 0,
  smile: 0,
  actionProgress: 0,
});

/**
 * The scan state machine. Feed it face observations frame by frame; read the
 * snapshot to render; listen for `capture_requested` to take photos.
 *
 * It holds no timers and touches no platform API: time only moves when
 * `process` is called with a timestamp. That makes every path reproducible in
 * tests and identical on React Native and the web.
 *
 * Use one clock for every `now` you pass (the default is `Date.now()`). Time
 * that goes backwards is treated as not having moved.
 *
 * The engine has no photo timeout of its own: once it asks for a photo it
 * waits for `resolveCapture`. `ScanSession` enforces one for you.
 */
export class LivenessEngine {
  readonly config: ResolvedConfig;

  private readonly rng: Rng;
  private readonly snapshotListeners = new Set<() => void>();
  private readonly eventListeners = new Set<ScanEventListener>();
  private readonly queue: ScanEvent[] = [];
  private flushing = false;
  private frameAspect = DEFAULT_FRAME_ASPECT;

  // Session
  private id = '';
  private steps: LivenessAction[] = [];
  private results: StepResult[] = [];
  private status: ScanStatus = 'positioning';
  private guidance: Guidance = 'no_face';
  private stepIndex = 0;
  private failure: FailureReason | null = null;
  private summary: ScanSummary | null = null;
  private startedAt = 0;
  private timeouts = 0;
  private restarts = 0;
  private substitutions = 0;

  // Framing
  private faceDetected = false;
  private aligned = false;
  private steadySince = -1;
  private pitchSum = 0;
  private pitchCount = 0;

  // What we have learned about this user
  private basePitch = 0;
  private eyeEma = -1;
  private eyeBaseline = 0;
  private smileEma = -1;
  /** The least the user has been smiling since the current action was asked for. */
  private smileFloor = 1;

  // Current action
  private detector: Detector | null = null;
  private armedAt = 0;
  private cooldownUntil = -1;
  private slotTimeouts = 0;

  // Final photo
  private finalSince = -1;
  private finalFailures = 0;

  // Photos
  private pending: CaptureRequest | null = null;
  private captureSeq = 0;
  /** A photo was just resolved: the pause it caused in the frame stream is not an interruption. */
  private afterCapture = false;

  // Continuity
  private lastFace: SeenFace | null = null;
  private lastFrameAt = 0;
  /** The latest time the engine has been told about. Never goes backwards. */
  private clock = 0;

  // Animation
  private actionProgress = 0;
  private live: LiveReading = NO_FACE;

  // Lighting
  private brightness: number | null = null;
  private lightIssue: 'too_dark' | 'too_bright' | null = null;
  private lightBlockedSince = -1;

  private snapshot: ScanSnapshot;

  constructor(config: LivenessConfig = {}) {
    this.config = resolveConfig(config);
    this.rng = createRng(this.config.seed);
    this.id = this.config.sessionId ?? createSessionId(this.rng, Date.now());
    this.beginSequence();
    this.snapshot = this.buildSnapshot();
  }

  get sessionId(): string {
    return this.id;
  }

  /** The actions of the current run, in order. Changes after a restart or a substitution. */
  get sequence(): readonly LivenessAction[] {
    return this.steps;
  }

  /** Stable reference while nothing changed. Safe for `useSyncExternalStore`. */
  getSnapshot = (): ScanSnapshot => this.snapshot;

  /** Called whenever the snapshot changes. Returns the unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  };

  /** Called for every event (step started, capture requested, completed, ...). */
  on(listener: ScanEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  /** The photo the host is expected to take right now, if any. */
  getPendingCapture(): CaptureRequest | null {
    return this.pending;
  }

  /** Facts about the finished session, or null before it completes. */
  getSummary(): ScanSummary | null {
    return this.summary;
  }

  /**
   * Milliseconds left for the current action, or null when no action is
   * running. Pass the current time on the clock you use for `process`;
   * without it the time of the last frame is used.
   */
  getTimeRemaining(now?: number): number | null {
    if (this.status !== 'challenge' || this.cooldownUntil >= 0) return null;
    const at = now !== undefined && Number.isFinite(now) ? Math.max(now, this.clock) : this.clock;
    return Math.max(0, this.config.timing.actionTimeoutMs - (at - this.armedAt));
  }

  /**
   * Readings from the latest frame for animation: where the face is, how the
   * head is turned and how far the current action has got. Unlike the
   * snapshot they change on every frame and never notify subscribers, so read
   * them right after feeding a frame.
   */
  getLive = (): LiveReading => this.live;

  /**
   * Report how bright the scene is: a light level 0..1, or null when it
   * cannot be measured. Adapters call this a couple of times a second. While
   * the scene is too dark or washed out the flow waits and says why. After
   * `timing.lightPatienceMs` with a well framed face it carries on anyway:
   * the user has been told, and a doubtful reading must not lock anyone out.
   */
  setBrightness(level: number | null): void {
    if (level === null || !Number.isFinite(level)) {
      this.brightness = null;
      this.lightIssue = null;
      return;
    }
    const sample = Math.min(1, Math.max(0, level));
    const value = this.brightness === null ? sample : this.brightness + LIGHT_SMOOTHING * (sample - this.brightness);
    this.brightness = value;
    const { minBrightness, maxBrightness } = this.config.thresholds;
    // Leaving a state needs a little more than entering it, so the message does not flicker.
    if (this.lightIssue === 'too_dark' && value >= minBrightness + LIGHT_MARGIN) this.lightIssue = null;
    if (this.lightIssue === 'too_bright' && value <= maxBrightness - LIGHT_MARGIN) this.lightIssue = null;
    if (this.lightIssue === null) {
      if (value < minBrightness) this.lightIssue = 'too_dark';
      else if (value > maxBrightness) this.lightIssue = 'too_bright';
    }
    // Good light again: the next time it turns bad the user gets the full warning.
    if (this.lightIssue === null) this.lightBlockedSince = -1;
  }

  /**
   * Feed one frame's faces.
   *
   * @param faces every face the detector found (empty when none)
   * @param now timestamp in milliseconds; defaults to `Date.now()`
   * @param frameAspect upright frame height / width, when the adapter knows it
   */
  process(faces: readonly FaceObservation[], now: number = Date.now(), frameAspect?: number): ScanSnapshot {
    if (frameAspect !== undefined && Number.isFinite(frameAspect) && frameAspect > 0) {
      this.frameAspect = frameAspect;
    }
    if (this.isOver() || !Number.isFinite(now)) return this.snapshot;
    this.actionProgress = 0;
    this.live = NO_FACE;

    // One clock that never runs backwards: every timer below depends on it.
    const time = Math.max(now, this.clock);
    this.clock = time;
    const timing = this.config.timing;

    if (this.afterCapture) {
      // Taking a photo pauses the frame stream on many devices. That silence
      // is ours, not the user leaving.
      this.afterCapture = false;
      this.lastFrameAt = time;
      if (this.lastFace) this.lastFace.at = time;
    }

    const silence = this.lastFrameAt > 0 ? time - this.lastFrameAt : 0;
    if (this.status === 'positioning') {
      // Nothing has started yet, but "steady for a moment" must mean one
      // unbroken moment, not two frames either side of a long pause.
      if (silence > timing.faceLostMs) this.forgetFraming();
    } else if (this.status !== 'capturing' && silence > timing.maxFrameGapMs) {
      // The camera went quiet (app in the background, camera paused). Whoever
      // is in front of it now has to start again.
      this.restart('interrupted');
    }
    this.lastFrameAt = time;
    if (this.isOver()) return this.commit();

    if (
      timing.sessionTimeoutMs > 0 &&
      this.startedAt > 0 &&
      this.status !== 'capturing' &&
      time - this.startedAt > timing.sessionTimeoutMs
    ) {
      this.fail('session_expired');
      return this.commit();
    }

    const usable = faces.filter(isUsableFace).map(cleanFace);
    const { primary, crowded } = pickPrimary(usable, this.config.thresholds.secondaryFaceRatio);
    if (primary) {
      this.onFace(primary, crowded, time);
      if (!this.isOver()) this.live = this.readLive(primary);
    } else {
      this.onNoFace(time);
    }
    return this.commit();
  }

  private readLive(face: FaceObservation): LiveReading {
    const placement = measure(face, this.frameAspect, this.config.previewAspect);
    const left = face.leftEyeOpen;
    const right = face.rightEyeOpen;
    return {
      face: true,
      offsetX: placement.dx * 2,
      offsetY: placement.dy * 2,
      size: placement.width,
      yaw: face.yaw,
      pitch: face.pitch - this.basePitch,
      roll: face.roll,
      eyesOpen: left !== undefined && right !== undefined ? (left + right) / 2 : 1,
      smile: face.smile ?? 0,
      // Only while an action is being asked for; the cool-down after a pass shows the next step from 0.
      actionProgress: this.status === 'challenge' ? this.actionProgress : 0,
    };
  }

  /**
   * Report the outcome of a photo requested through `capture_requested`.
   *
   * Returns true when the photo belongs to the live session and should be
   * kept. A false return means the session moved on (it restarted, failed, or
   * the capture did not succeed): discard the photo.
   *
   * @param now the current time on the clock you use for `process`. Optional:
   *   it only makes the completion timestamp exact.
   */
  resolveCapture(id: number, success: boolean, now?: number): boolean {
    const request = this.pending;
    if (!request || request.id !== id) return false;
    this.pending = null;
    if (now !== undefined && Number.isFinite(now)) this.clock = Math.max(this.clock, now);
    this.afterCapture = true;

    if (request.kind === 'action') {
      const last = this.results[this.results.length - 1];
      if (last) last.captured = success;
      this.cool(this.clock);
      this.commit();
      return success;
    }

    if (success) {
      this.complete(this.clock);
      this.commit();
      return true;
    }

    this.finalFailures += 1;
    if (this.finalFailures >= MAX_FINAL_CAPTURE_FAILURES) {
      this.fail('capture_failed');
    } else {
      this.status = 'finalizing';
      this.finalSince = -1;
      this.armedAt = this.clock;
      this.guidance = 'look_straight';
    }
    this.commit();
    return false;
  }

  /** Start a fresh session: new sequence, counters cleared, new id unless one was configured. */
  reset(now: number = Date.now()): void {
    // Events from the run being thrown away must not reach listeners afterwards.
    this.queue.length = 0;
    this.id = this.config.sessionId ?? createSessionId(this.rng, Number.isFinite(now) ? now : Date.now());
    this.failure = null;
    this.summary = null;
    this.startedAt = 0;
    this.timeouts = 0;
    this.restarts = 0;
    this.substitutions = 0;
    this.faceDetected = false;
    this.lastFrameAt = 0;
    this.afterCapture = false;
    this.beginSequence();
    this.commit();
  }

  // ---------------------------------------------------------------------------
  // Frame handling
  // ---------------------------------------------------------------------------

  private onNoFace(now: number): void {
    const last = this.lastFace;
    const goneFor = last ? now - last.at : Number.POSITIVE_INFINITY;

    if (goneFor <= FLICKER_MS) {
      this.checkTimeouts(now);
      return;
    }

    if (this.faceDetected) {
      this.faceDetected = false;
      this.emit({ type: 'face_lost' });
    }
    this.aligned = false;
    this.steadySince = -1;
    this.finalSince = -1;

    // Continuity is what ties every action and every photo to one person. Once
    // the face has been gone long enough for someone else to step in, start over.
    if (this.hasProgress() && goneFor > this.config.timing.faceLostMs) {
      this.restart('face_lost');
      return;
    }
    if (this.status === 'capturing') return;
    // In the dark the detector finds nothing: say why, not just "no face".
    this.guidance = this.lightIssue === 'too_dark' ? 'too_dark' : 'no_face';
    this.checkTimeouts(now);
  }

  private onFace(face: FaceObservation, crowded: boolean, now: number): void {
    const placement = measure(face, this.frameAspect, this.config.previewAspect);

    if (this.lastFace && this.isDifferentFace(face, placement, this.lastFace)) {
      if (this.hasProgress()) {
        this.restart('face_changed');
        if (this.isOver()) return;
      } else {
        // Someone else stepped in before anything started: nothing learned
        // about the first person applies to the second.
        this.forgetFraming();
      }
    }
    this.lastFace = {
      cx: placement.cx,
      cy: placement.cy,
      width: face.bounds.width,
      at: now,
      trackingId: face.trackingId,
    };
    if (!this.faceDetected) {
      this.faceDetected = true;
      this.emit({ type: 'face_found' });
    }
    this.learn(face);

    switch (this.status) {
      case 'positioning':
        this.position(face, placement, crowded, now);
        break;
      case 'challenge':
        this.challenge(face, placement, crowded, now);
        break;
      case 'finalizing':
        this.finalize(face, placement, crowded, now);
        break;
      default:
        // 'capturing': hold everything until the host resolves the photo.
        break;
    }
  }

  /**
   * A tracker id that carries over means the same face. Without one, the face
   * must not have jumped across the frame or changed size abruptly.
   */
  private isDifferentFace(face: FaceObservation, placement: Placement, last: SeenFace): boolean {
    if (face.trackingId !== undefined && last.trackingId !== undefined && face.trackingId === last.trackingId) {
      return false;
    }
    const jump = Math.hypot(placement.cx - last.cx, placement.cy - last.cy);
    const ratio = face.bounds.width / last.width;
    return jump > this.config.thresholds.maxFaceJump || ratio > 1.8 || ratio < 0.55;
  }

  /** Track how open this user's eyes read and how neutral their face gets. */
  private learn(face: FaceObservation): void {
    if (!canClassify(face, this.config.thresholds, this.basePitch)) return;
    if (face.leftEyeOpen !== undefined && face.rightEyeOpen !== undefined) {
      const level = Math.min(face.leftEyeOpen, face.rightEyeOpen);
      this.eyeEma = this.eyeEma < 0 ? level : this.eyeEma + READING_SMOOTHING * (level - this.eyeEma);
      if (this.eyeEma > this.eyeBaseline) this.eyeBaseline = this.eyeEma;
    }
    if (face.smile !== undefined) {
      // Smoothed, so a single low reading from a smiling still image is not a "neutral face".
      this.smileEma = this.smileEma < 0 ? face.smile : this.smileEma + READING_SMOOTHING * (face.smile - this.smileEma);
      if (this.smileEma < this.smileFloor) this.smileFloor = this.smileEma;
    }
  }

  /** True while poor light should still hold the flow back. Call only while there is a light problem. */
  private lightBlocks(now: number): boolean {
    if (this.lightBlockedSince < 0) this.lightBlockedSince = now;
    const patience = this.config.timing.lightPatienceMs;
    return patience <= 0 || now - this.lightBlockedSince < patience;
  }

  private position(face: FaceObservation, placement: Placement, crowded: boolean, now: number): void {
    const thresholds = this.config.thresholds;
    if (crowded) return this.unsteady('multiple_faces', false);
    const issue = placementIssue(placement, thresholds, this.aligned ? ALIGNED_SLACK : 1);
    if (issue) return this.unsteady(issue, false);
    if (this.lightIssue && this.lightBlocks(now)) return this.unsteady(this.lightIssue, true);
    if (Math.abs(face.yaw) > thresholds.frontalYaw || Math.abs(face.pitch) > START_MAX_PITCH) {
      return this.unsteady('look_straight', true);
    }

    this.aligned = true;
    if (this.steadySince < 0) {
      this.steadySince = now;
      this.pitchSum = 0;
      this.pitchCount = 0;
    }
    this.pitchSum += face.pitch;
    this.pitchCount += 1;
    this.guidance = 'hold_still';
    if (now - this.steadySince < this.config.timing.steadyMs) return;

    this.basePitch = this.pitchSum / this.pitchCount;
    if (this.startedAt === 0) this.startedAt = now;
    this.emit({ type: 'started', sessionId: this.id, steps: this.steps.slice() });
    if (this.steps.length === 0) this.afterSteps(now);
    else this.arm(now);
  }

  private unsteady(guidance: Guidance, aligned: boolean): void {
    this.aligned = aligned;
    this.steadySince = -1;
    this.finalSince = -1;
    this.guidance = guidance;
  }

  /** Before anything has started: drop what was gathered about whoever was in frame. */
  private forgetFraming(): void {
    this.steadySince = -1;
    this.pitchSum = 0;
    this.pitchCount = 0;
    this.eyeEma = -1;
    this.eyeBaseline = 0;
    this.smileEma = -1;
    this.smileFloor = 1;
  }

  private challenge(face: FaceObservation, placement: Placement, crowded: boolean, now: number): void {
    if (this.cooldownUntil >= 0) {
      if (now >= this.cooldownUntil) this.advance(now);
      else this.guidance = 'action_passed';
      return;
    }
    if (this.checkTimeouts(now)) return;

    const { thresholds, timing } = this.config;
    if (crowded) {
      this.aligned = false;
      this.guidance = 'multiple_faces';
      return;
    }
    const issue = placementIssue(placement, thresholds, CHALLENGE_SLACK);
    if (issue) {
      this.aligned = false;
      this.guidance = issue;
      return;
    }
    this.aligned = true;

    const action = this.steps[this.stepIndex];
    if (!action || !this.detector || now - this.armedAt < timing.minActionMs) {
      this.guidance = 'perform_action';
      return;
    }
    const verdict = this.detector.update(face, now, {
      thresholds,
      timing,
      basePitch: this.basePitch,
      eyeBaseline: this.eyeBaseline,
      smileFloor: this.smileFloor,
      hold: this.wantsCapture(action) && actionKind(action) === 'pose',
    });
    if (verdict.passed) {
      this.pass(action, now);
    } else {
      this.guidance = verdict.hint ?? 'perform_action';
      this.actionProgress = verdict.progress;
    }
  }

  private finalize(face: FaceObservation, placement: Placement, crowded: boolean, now: number): void {
    if (this.checkTimeouts(now)) return;
    const { thresholds, timing } = this.config;
    if (crowded) return this.unsteady('multiple_faces', false);
    const issue = placementIssue(placement, thresholds, this.aligned ? ALIGNED_SLACK : 1);
    if (issue) return this.unsteady(issue, false);
    if (this.lightIssue && this.lightBlocks(now)) return this.unsteady(this.lightIssue, true);

    const frontal =
      Math.abs(face.yaw) <= thresholds.frontalYaw &&
      Math.abs(face.pitch - this.basePitch) <= thresholds.frontalPitch &&
      Math.abs(face.roll) <= thresholds.frontalRoll;
    if (!frontal || !this.eyesOpen(face)) return this.unsteady('look_straight', true);

    this.aligned = true;
    if (this.finalSince < 0) this.finalSince = now;
    this.guidance = 'hold_still';
    if (now - this.finalSince >= timing.finalHoldMs) this.requestCapture('final', null, 'capturing');
  }

  /** For the final photo. Unknown readings never block; the cut-off follows the user's own baseline. */
  private eyesOpen(face: FaceObservation): boolean {
    if (face.leftEyeOpen === undefined || face.rightEyeOpen === undefined) return true;
    const thresholds = this.config.thresholds;
    if (!canClassify(face, thresholds, this.basePitch)) return true;
    const cut = eyeCutoffs(thresholds, this.eyeBaseline);
    const open = this.eyeBaseline > 0 ? Math.min(cut.open, this.eyeBaseline * 0.75) : cut.open;
    return Math.min(face.leftEyeOpen, face.rightEyeOpen) >= open;
  }

  // ---------------------------------------------------------------------------
  // Transitions
  // ---------------------------------------------------------------------------

  private arm(now: number): void {
    const action = this.steps[this.stepIndex];
    if (!action) return;
    this.status = 'challenge';
    this.detector = createDetector(action);
    this.armedAt = now;
    this.cooldownUntil = -1;
    this.guidance = 'perform_action';
    // "Neutral, then smiling" has to happen after the smile was asked for: start
    // from how the face reads now, not from the calmest moment earlier on.
    this.smileFloor = this.smileEma < 0 ? 1 : this.smileEma;
    this.emit({ type: 'step_started', action, index: this.stepIndex });
  }

  private pass(action: LivenessAction, now: number): void {
    const durationMs = now - this.armedAt;
    this.results.push({ action, durationMs, timeouts: this.slotTimeouts, captured: false });
    this.slotTimeouts = 0;
    this.emit({ type: 'step_passed', action, index: this.stepIndex, durationMs });
    if (this.wantsCapture(action)) this.requestCapture('action', action, 'hold_pose');
    else this.cool(now);
  }

  /** The short "done" beat before the next instruction. */
  private cool(now: number): void {
    this.status = 'challenge';
    this.cooldownUntil = now + this.config.timing.stepCooldownMs;
    this.guidance = 'action_passed';
  }

  private advance(now: number): void {
    this.stepIndex += 1;
    this.cooldownUntil = -1;
    if (this.stepIndex < this.steps.length) this.arm(now);
    else this.afterSteps(now);
  }

  private afterSteps(now: number): void {
    if (!this.config.finalCapture) {
      this.complete(now);
      return;
    }
    this.status = 'finalizing';
    this.finalSince = -1;
    this.armedAt = now;
    this.guidance = 'look_straight';
  }

  private wantsCapture(action: LivenessAction): boolean {
    const mode = this.config.captureActions;
    if (mode === 'all') return true;
    if (mode === 'poses') return actionKind(action) === 'pose';
    return false;
  }

  private requestCapture(kind: CaptureKind, action: LivenessAction | null, guidance: Guidance): void {
    this.captureSeq += 1;
    const request: CaptureRequest = { id: this.captureSeq, kind, action };
    this.pending = request;
    this.status = 'capturing';
    this.guidance = guidance;
    this.emit({ type: 'capture_requested', request });
  }

  /** Returns true when a timeout changed the flow. */
  private checkTimeouts(now: number): boolean {
    const limit = this.config.timing.actionTimeoutMs;

    if (this.status === 'challenge' && this.cooldownUntil < 0) {
      if (now - this.armedAt <= limit) return false;
      const action = this.steps[this.stepIndex];
      if (!action) return false;
      this.timeouts += 1;
      this.slotTimeouts += 1;
      this.emit({ type: 'step_timeout', action, index: this.stepIndex, timeouts: this.timeouts });
      if (this.timeouts > this.config.maxTimeouts) {
        this.fail('timeout');
        return true;
      }
      if (this.config.substituteOnTimeout) {
        const next = pickSubstitute(this.config, this.steps, action, this.rng);
        if (next) {
          this.steps[this.stepIndex] = next;
          this.substitutions += 1;
          this.emit({ type: 'step_substituted', from: action, to: next, index: this.stepIndex });
        }
      }
      this.arm(now);
      return true;
    }

    if (this.status === 'finalizing') {
      if (now - this.armedAt <= limit) return false;
      this.timeouts += 1;
      if (this.timeouts > this.config.maxTimeouts) {
        this.fail('timeout');
        return true;
      }
      this.armedAt = now;
      this.finalSince = -1;
      return true;
    }
    return false;
  }

  private restart(reason: RestartReason): void {
    this.restarts += 1;
    this.emit({ type: 'restarted', reason, restarts: this.restarts });
    if (this.restarts > this.config.maxRestarts) {
      this.fail('face_lost');
      return;
    }
    this.beginSequence();
  }

  /** Everything that belongs to one run through the actions. */
  private beginSequence(): void {
    this.steps = buildSteps(this.config, this.rng);
    this.results = [];
    this.stepIndex = 0;
    this.status = 'positioning';
    this.guidance = 'no_face';
    this.detector = null;
    this.actionProgress = 0;
    this.live = NO_FACE;
    this.armedAt = 0;
    this.cooldownUntil = -1;
    this.slotTimeouts = 0;
    this.aligned = false;
    this.finalSince = -1;
    this.finalFailures = 0;
    this.basePitch = 0;
    this.forgetFraming();
    this.lastFace = null;
    this.pending = null;
    this.lightBlockedSince = -1;
  }

  private complete(now: number): void {
    this.status = 'completed';
    this.guidance = 'completed';
    this.pending = null;
    const friction = 0.12 * this.timeouts + 0.18 * this.restarts + 0.05 * this.substitutions;
    const summary: ScanSummary = {
      sessionId: this.id,
      mode: this.config.mode,
      startedAt: this.startedAt,
      completedAt: now,
      durationMs: now - this.startedAt,
      steps: this.results.map((step) => ({ ...step })),
      timeouts: this.timeouts,
      restarts: this.restarts,
      substitutions: this.substitutions,
      brightness: this.brightness === null ? null : Math.round(this.brightness * 100) / 100,
      score: Math.round(Math.min(1, Math.max(0, 1 - friction)) * 100) / 100,
      sdkVersion: SDK_VERSION,
    };
    this.summary = summary;
    this.emit({ type: 'completed', summary });
  }

  private fail(reason: FailureReason): void {
    this.status = 'failed';
    this.guidance = 'failed';
    this.failure = reason;
    this.pending = null;
    this.emit({ type: 'failed', reason });
  }

  private hasProgress(): boolean {
    return this.status === 'challenge' || this.status === 'capturing' || this.status === 'finalizing';
  }

  private isOver(): boolean {
    return this.status === 'completed' || this.status === 'failed';
  }

  // ---------------------------------------------------------------------------
  // Output
  // ---------------------------------------------------------------------------

  private buildSnapshot(): ScanSnapshot {
    const stepCount = this.steps.length;
    const total = stepCount + (this.config.finalCapture ? 1 : 0);
    const done = this.results.length + (this.status === 'completed' && this.config.finalCapture ? 1 : 0);
    let action: LivenessAction | null = null;
    if (this.status === 'challenge') action = this.steps[this.stepIndex] ?? null;
    else if (this.status === 'capturing' && this.pending) action = this.pending.action;
    return {
      status: this.status,
      guidance: this.guidance,
      action,
      stepIndex: Math.min(this.stepIndex, Math.max(0, stepCount - 1)),
      stepCount,
      completedSteps: this.results.length,
      progress: this.status === 'completed' ? 1 : total === 0 ? 0 : done / total,
      faceDetected: this.faceDetected,
      faceAligned: this.aligned,
      failure: this.failure,
    };
  }

  private commit(): ScanSnapshot {
    const next = this.buildSnapshot();
    const previous = this.snapshot;
    if (SNAPSHOT_KEYS.some((key) => previous[key] !== next[key])) {
      this.snapshot = next;
      for (const listener of Array.from(this.snapshotListeners)) listener();
    }
    this.flush();
    return this.snapshot;
  }

  private emit(event: ScanEvent): void {
    this.queue.push(event);
  }

  /**
   * Events go out after the state is consistent, so a listener may call back
   * into the engine. A listener that throws does not stop the others; its
   * error is rethrown once every listener has been told.
   */
  private flush(): void {
    if (this.flushing) return;
    this.flushing = true;
    let failed = false;
    let failure: unknown;
    try {
      let event = this.queue.shift();
      while (event) {
        for (const listener of Array.from(this.eventListeners)) {
          try {
            listener(event);
          } catch (error) {
            if (!failed) {
              failed = true;
              failure = error;
            }
          }
        }
        event = this.queue.shift();
      }
    } finally {
      this.flushing = false;
    }
    if (failed) throw failure;
  }
}

export function createEngine(config?: LivenessConfig): LivenessEngine {
  return new LivenessEngine(config);
}
