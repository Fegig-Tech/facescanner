/**
 * The platform-independent core, re-exported by both packages.
 *
 * Plain TypeScript with no React, React Native or DOM dependency, so it also
 * runs in Node (tests, replaying a session on a server).
 */
export { LivenessEngine, createEngine } from './engine';
export { ScanSession } from './session';
export {
  ALL_ACTIONS,
  DEFAULT_THRESHOLDS,
  DEFAULT_TIMING,
  MODE_PRESETS,
  actionKind,
  buildSteps,
  resolveConfig,
} from './config';
export { DEFAULT_FRAME_ASPECT, measure, placementIssue } from './geometry';
export { createRng } from './random';
export {
  defaultStrings,
  guidanceText,
  resolveStrings,
  stepCounterText,
} from './strings';
export { SDK_VERSION } from './version';

export type { ActionKind } from './config';
export type { ScanSessionOptions, SessionCallbacks, SessionPhase, SessionState } from './session';
export type { Placement, PlacementIssue } from './geometry';
export type { ScannerStringOverrides, ScannerStrings } from './strings';
export type {
  Bounds,
  CaptureKind,
  CaptureRequest,
  FaceObservation,
  FailureReason,
  Guidance,
  LivenessAction,
  LiveReading,
  LivenessConfig,
  PhotoMeta,
  ResolvedConfig,
  RestartReason,
  ScanEvent,
  ScanEventListener,
  ScanFailure,
  ScanFailureReason,
  ScanMode,
  ScanPhoto,
  ScanResult,
  ScanSnapshot,
  ScanStatus,
  ScanSummary,
  StepResult,
  Thresholds,
  Timing,
} from './types';
export { exposureBrightness, lumaBrightness, pixelBrightness, rgbaBrightness } from './light';
export { DEFAULT_PREVIEW_ASPECT } from './geometry';
