/**
 * @fegig-tech/facescanner-web
 *
 * Framework-free: works in plain pages and inside React, Vue, Svelte or Angular.
 * Needs `@mediapipe/tasks-vision` installed unless you pass your own `detector`.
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
