import { LivenessEngine } from './engine';
import type {
  CaptureRequest,
  FaceObservation,
  LivenessConfig,
  ScanEvent,
  ScanFailure,
  ScanPhoto,
  ScanResult,
  ScanSummary,
} from './types';

/**
 * One scan from start to verdict: the engine plus everything around it that a
 * camera integration needs (taking photos, throwing away photos that no longer
 * belong, running the host's `verify`, reporting the outcome).
 *
 * Framework-free. The React hook and the browser scanner are thin layers on it.
 */

export type SessionPhase =
  /** The engine is running. */
  | 'scanning'
  /** The scan finished and the host's `verify` callback is running. */
  | 'verifying'
  | 'success'
  | 'failed';

export interface SessionState<TPhoto> {
  phase: SessionPhase;
  failure: ScanFailure | null;
  result: ScanResult<TPhoto> | null;
}

export interface SessionCallbacks<TPhoto> {
  /** Take a photo with the platform camera. Reject when it cannot be taken. */
  capture: (request: CaptureRequest) => Promise<TPhoto>;
  /**
   * Called for photos that were taken but will never be handed to you (the
   * run they belonged to was thrown away, or they arrived too late), so the
   * platform can free them. Photos passed to `verify` or `onComplete` are
   * yours and are never discarded.
   */
  discard?: (photo: TPhoto) => void;
  /**
   * Decide whether the scan is accepted, typically by sending the result to
   * your backend. Resolve true to accept.
   */
  verify?: (result: ScanResult<TPhoto>) => boolean | Promise<boolean>;
  onComplete?: (result: ScanResult<TPhoto>) => void;
  onFailure?: (failure: ScanFailure) => void;
  onEvent?: (event: ScanEvent) => void;
  /**
   * Frames arriving faster than this are skipped. Default 30. Processing a
   * frame is cheap and the UI only changes when the guidance changes, so there
   * is little reason to go lower; a higher rate catches quick blinks better.
   */
  maxFps?: number;
  /** A photo that takes longer than this counts as failed. Default 8000. */
  captureTimeoutMs?: number;
}

export interface ScanSessionOptions<TPhoto> extends SessionCallbacks<TPhoto> {
  config?: LivenessConfig;
}

const DEFAULT_MAX_FPS = 30;
const DEFAULT_CAPTURE_TIMEOUT_MS = 8000;
/**
 * Frames never arrive exactly on the beat. A frame is skipped only when it
 * comes well inside the interval, so a 30 fps camera is not halved by jitter.
 */
const THROTTLE_SLACK = 0.75;

/**
 * Milliseconds on a clock that never runs backwards. Wall-clock time can be
 * set back (time sync, the user changing the date); a scan must not freeze or
 * time out because of that. Anchored to the wall clock once, so timestamps in
 * the result are still real dates.
 */
function createClock(): () => number {
  const timer = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance : null;
  if (!timer) return () => Date.now();
  const origin = Date.now() - timer.now();
  return () => origin + timer.now();
}

/** A host callback must never be able to break the scan. Its error still surfaces, a moment later. */
function report(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

export class ScanSession<TPhoto> {
  readonly engine: LivenessEngine;

  private callbacks: SessionCallbacks<TPhoto>;
  private state: SessionState<TPhoto> = { phase: 'scanning', failure: null, result: null };
  private readonly listeners = new Set<() => void>();
  private readonly now = createClock();
  /** Photos taken in the current run that have not been handed to the host yet. */
  private photos: Array<ScanPhoto<TPhoto>> = [];
  /** Bumped whenever the attempt changes, so late async work can tell it is stale. */
  private attempt = 0;
  private capturing: number | null = null;
  private lastFeed = Number.NEGATIVE_INFINITY;
  private paused = false;
  private unsubscribe: (() => void) | null = null;

  constructor(options: ScanSessionOptions<TPhoto>) {
    const { config, ...callbacks } = options;
    this.callbacks = callbacks;
    this.engine = new LivenessEngine(config);
  }

  /** Stable reference while nothing changed. */
  getState = (): SessionState<TPhoto> => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Swap callbacks (they are usually new closures on every render) without restarting. */
  setCallbacks(callbacks: SessionCallbacks<TPhoto>): void {
    this.callbacks = callbacks;
  }

  /** While paused, incoming frames are ignored (screen hidden, app in the background). */
  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  /** Begin listening to the engine. Safe to call again after `stop`. */
  start(): void {
    if (this.unsubscribe) return;
    this.attempt += 1;
    this.unsubscribe = this.engine.on((event) => this.handle(event));
    if (this.state.phase === 'verifying') {
      // The session was stopped while the host was verifying, so that answer
      // was dropped. There is nothing to wait for: scan again.
      this.setState({ phase: 'scanning', failure: null, result: null });
      this.engine.reset(this.now());
      return;
    }
    // A request raised while nobody was listening would otherwise stall the flow.
    const waiting = this.engine.getPendingCapture();
    if (waiting) this.runCapture(waiting);
  }

  /** Stop listening and abandon in-flight work. Photos not yet handed over are released. */
  stop(): void {
    if (!this.unsubscribe) return;
    this.unsubscribe();
    this.unsubscribe = null;
    this.attempt += 1;
    this.capturing = null;
    this.dropPhotos();
  }

  /** Hand every detector result to this. */
  feed = (faces: readonly FaceObservation[], frameAspect?: number): void => {
    if (this.paused || !this.unsubscribe || this.state.phase !== 'scanning') return;
    const now = this.now();
    const maxFps = this.callbacks.maxFps ?? DEFAULT_MAX_FPS;
    if (Number.isFinite(maxFps) && maxFps > 0 && now - this.lastFeed < (1000 / maxFps) * THROTTLE_SLACK) return;
    this.lastFeed = now;
    this.engine.process(faces, now, frameAspect);
  };

  /** Throw the current attempt away and start again. */
  restart = (): void => {
    this.attempt += 1;
    this.capturing = null;
    this.dropPhotos();
    this.setState({ phase: 'scanning', failure: null, result: null });
    this.engine.reset(this.now());
  };

  // ---------------------------------------------------------------------------

  private setState(next: SessionState<TPhoto>): void {
    this.state = next;
    for (const listener of Array.from(this.listeners)) listener();
  }

  /** Captured when async work starts; false once the attempt it belongs to is gone. */
  private stillCurrent(): () => boolean {
    const attempt = this.attempt;
    return () => this.unsubscribe !== null && this.attempt === attempt;
  }

  private discard(photo: TPhoto): void {
    const discard = this.callbacks.discard;
    if (!discard) return;
    try {
      discard(photo);
    } catch (error) {
      report(error);
    }
  }

  private dropPhotos(): void {
    const photos = this.photos;
    this.photos = [];
    for (const photo of photos) this.discard(photo);
  }

  private handle(event: ScanEvent): void {
    // Our own handling first: a host callback that throws must not leave a
    // photo request unanswered or a finished scan unreported.
    switch (event.type) {
      case 'capture_requested':
        this.runCapture(event.request);
        break;
      case 'restarted':
        this.dropPhotos();
        break;
      case 'completed':
        this.finish(event.summary);
        break;
      case 'failed':
        this.dropPhotos();
        this.fail({ reason: event.reason, sessionId: this.engine.sessionId });
        break;
      default:
        break;
    }
    try {
      this.callbacks.onEvent?.(event);
    } catch (error) {
      report(error);
    }
  }

  private fail(failure: ScanFailure): void {
    this.setState({ phase: 'failed', failure, result: null });
    try {
      this.callbacks.onFailure?.(failure);
    } catch (error) {
      report(error);
    }
  }

  private finish(summary: ScanSummary): void {
    // From here the photos belong to the host: they go to `verify` and
    // `onComplete`, and stopping or restarting later must not discard them.
    const photos = this.photos;
    this.photos = [];
    const result: ScanResult<TPhoto> = {
      ...summary,
      photos,
      selfie: photos.find((photo) => photo.kind === 'final') ?? null,
    };
    const accept = () => {
      this.setState({ phase: 'success', failure: null, result });
      try {
        this.callbacks.onComplete?.(result);
      } catch (error) {
        report(error);
      }
    };
    const verify = this.callbacks.verify;
    if (!verify) {
      accept();
      return;
    }
    this.setState({ phase: 'verifying', failure: null, result: null });
    const isCurrent = this.stillCurrent();
    Promise.resolve()
      .then(() => verify(result))
      .then(
        (ok) => {
          if (!isCurrent()) return;
          if (ok) accept();
          else this.fail({ reason: 'rejected', sessionId: summary.sessionId });
        },
        (error: unknown) => {
          if (!isCurrent()) return;
          const message = error instanceof Error ? error.message : String(error);
          this.fail({ reason: 'verify_error', sessionId: summary.sessionId, message });
        },
      );
  }

  private runCapture(request: CaptureRequest): void {
    if (this.capturing === request.id) return;
    this.capturing = request.id;
    const isCurrent = this.stillCurrent();
    let settled = false;

    const give = (photo: TPhoto) => {
      if (settled || !isCurrent()) {
        // Too late (the time limit passed) or for a run that is gone.
        this.discard(photo);
        return;
      }
      settled = true;
      clearTimeout(timer);
      const entry: ScanPhoto<TPhoto> = {
        ...photo,
        kind: request.kind,
        action: request.action,
        capturedAt: Math.round(this.now()),
      };
      // Add it first: accepting the final photo completes the session
      // synchronously, and the result is built from this list.
      this.photos.push(entry);
      if (!this.engine.resolveCapture(request.id, true, this.now())) {
        this.photos = this.photos.filter((item) => item !== entry);
        this.discard(photo);
      }
    };
    const giveUp = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (isCurrent()) this.engine.resolveCapture(request.id, false, this.now());
    };

    const timer = setTimeout(giveUp, this.callbacks.captureTimeoutMs ?? DEFAULT_CAPTURE_TIMEOUT_MS);
    let pending: Promise<TPhoto>;
    try {
      pending = Promise.resolve(this.callbacks.capture(request));
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.then(give, giveUp);
  }
}
