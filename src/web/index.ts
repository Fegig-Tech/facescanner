/**
 * liveness-web
 *
 * Framework-free: works in plain pages and inside React, Vue, Svelte or Angular.
 * Installs `@mediapipe/tasks-vision` at the exact version it is tested with.
 */
export { mountFaceScanner } from './FaceScanner';
export type { WebFaceScanner, WebPhoto, WebScanResult, WebScannerOptions, WebTheme } from './FaceScanner';
export {
  DEFAULT_MODEL_PATH,
  DEFAULT_WASM_PATH,
  MEDIAPIPE_VERSION,
  anglesFromMatrix,
  createMediaPipeDetector,
  fromMediaPipe,
} from './mediapipe';
export type {
  MediaPipeAdapterOptions,
  MediaPipeDetectorOptions,
  MediaPipeResult,
  WebFaceDetector,
} from './mediapipe';

// The core, so one import is enough in a web app.
export * from '../core';
