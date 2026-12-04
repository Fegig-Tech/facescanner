import type { FaceObservation } from '../core/types';

/**
 * Adapter for MediaPipe Face Landmarker (`@mediapipe/tasks-vision`).
 *
 * The conversion is pure so it can be unit tested in Node. Only
 * `createMediaPipeDetector` touches the browser.
 */

/** The parts of a `FaceLandmarkerResult` the scanner reads. */
export interface MediaPipeResult {
  faceLandmarks?: ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>;
  faceBlendshapes?: ReadonlyArray<{ categories: ReadonlyArray<{ categoryName: string; score: number }> }>;
  facialTransformationMatrixes?: ReadonlyArray<{ data: ArrayLike<number> }>;
}

export interface MediaPipeAdapterOptions {
  /**
   * Blendshape scores rarely reach 1: a fully shut eye reads about 0.5-0.7 and
   * a clear smile about 0.5-0.8. These gains stretch them onto the 0..1
   * probabilities the engine's thresholds were written for.
   */
  blinkGain?: number;
  smileGain?: number;
  /** Swap left and right. Use when "turn left" completes on a right turn. */
  invertYaw?: boolean;
  /** Swap up and down. Use when "raise your head" completes on looking down. */
  invertPitch?: boolean;
}

const DEFAULT_BLINK_GAIN = 1.6;
const DEFAULT_SMILE_GAIN = 1.4;
const DEGREES = 180 / Math.PI;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Head angles from the 4x4 face transform (column-major, canonical face model
 * to camera space: x to the image's right, y up, z towards the camera).
 *
 * The third column is where the nose points. Unmirrored video shows the user's
 * left on the image's right, so a nose pointing towards +x is a turn to the
 * user's own left, and a nose pointing towards +y is looking up.
 */
export function anglesFromMatrix(data: ArrayLike<number>): { yaw: number; pitch: number; roll: number } | null {
  if (!data || data.length < 16) return null;
  const forwardX = Number(data[8]);
  const forwardY = Number(data[9]);
  const forwardZ = Number(data[10]);
  const rightY = Number(data[1]);
  const upY = Number(data[5]);
  const values = [forwardX, forwardY, forwardZ, rightY, upY];
  if (!values.every(Number.isFinite)) return null;
  return {
    yaw: Math.atan2(forwardX, forwardZ) * DEGREES,
    pitch: Math.atan2(forwardY, Math.hypot(forwardX, forwardZ)) * DEGREES,
    roll: Math.atan2(rightY, upY) * DEGREES,
  };
}

function scoreOf(
  categories: ReadonlyArray<{ categoryName: string; score: number }> | undefined,
  name: string,
): number | undefined {
  if (!categories) return undefined;
  for (const category of categories) {
    if (category.categoryName === name) return Number.isFinite(category.score) ? category.score : undefined;
  }
  return undefined;
}

/** Convert every face in a landmarker result. Faces without a usable pose are skipped. */
export function fromMediaPipe(result: MediaPipeResult | null | undefined, options: MediaPipeAdapterOptions = {}): FaceObservation[] {
  const faces: FaceObservation[] = [];
  const landmarkSets = result?.faceLandmarks;
  if (!landmarkSets) return faces;
  const blinkGain = options.blinkGain ?? DEFAULT_BLINK_GAIN;
  const smileGain = options.smileGain ?? DEFAULT_SMILE_GAIN;

  for (let index = 0; index < landmarkSets.length; index += 1) {
    const landmarks = landmarkSets[index];
    const matrix = result?.facialTransformationMatrixes?.[index];
    if (!landmarks || landmarks.length === 0 || !matrix) continue;
    const angles = anglesFromMatrix(matrix.data);
    if (!angles) continue;

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const point of landmarks) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
    if (!(maxX > minX) || !(maxY > minY)) continue;

    const face: FaceObservation = {
      bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
      yaw: options.invertYaw ? -angles.yaw : angles.yaw,
      pitch: options.invertPitch ? -angles.pitch : angles.pitch,
      roll: angles.roll,
    };

    const categories = result?.faceBlendshapes?.[index]?.categories;
    const blinkLeft = scoreOf(categories, 'eyeBlinkLeft');
    const blinkRight = scoreOf(categories, 'eyeBlinkRight');
    const smileLeft = scoreOf(categories, 'mouthSmileLeft');
    const smileRight = scoreOf(categories, 'mouthSmileRight');
    if (blinkLeft !== undefined) face.leftEyeOpen = 1 - clamp01(blinkLeft * blinkGain);
    if (blinkRight !== undefined) face.rightEyeOpen = 1 - clamp01(blinkRight * blinkGain);
    if (smileLeft !== undefined && smileRight !== undefined) {
      face.smile = clamp01(((smileLeft + smileRight) / 2) * smileGain);
    }
    faces.push(face);
  }
  return faces;
}

/** Something that finds faces in the current video frame. Implement this to use another detector. */
export interface WebFaceDetector {
  detect(video: HTMLVideoElement, timestampMs: number): FaceObservation[];
  close(): void;
}

export interface MediaPipeDetectorOptions extends MediaPipeAdapterOptions {
  /**
   * Folder that serves the MediaPipe WASM files. The default loads version
   * `MEDIAPIPE_VERSION` from the jsDelivr CDN, the same version this package
   * installs. For production, copy the `wasm` folder of that installed
   * `@mediapipe/tasks-vision` to your own host and point this at it.
   */
  wasmPath?: string;
  /** URL of `face_landmarker.task`. Defaults to Google's hosted model. */
  modelPath?: string;
  /** Default 'GPU'. Falls back to 'CPU' automatically if the GPU delegate fails to start. */
  delegate?: 'GPU' | 'CPU';
}

/**
 * The `@mediapipe/tasks-vision` version this package is built and tested with,
 * and the exact version it installs. The WASM files must come from the same
 * version as the JavaScript that loads them, so both are pinned rather than
 * "latest": a new upstream release can then never change what an app installs
 * or what an already deployed page loads.
 */
export const MEDIAPIPE_VERSION = '1.3.0';
export const DEFAULT_WASM_PATH = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
export const DEFAULT_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

/**
 * Load MediaPipe Face Landmarker. The library, its WASM and the model are
 * fetched here, on demand: none of it is part of this package's bundle.
 */
export async function createMediaPipeDetector(options: MediaPipeDetectorOptions = {}): Promise<WebFaceDetector> {
  const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
  const fileset = await FilesetResolver.forVisionTasks(options.wasmPath ?? DEFAULT_WASM_PATH);
  const build = (delegate: 'GPU' | 'CPU') =>
    FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: options.modelPath ?? DEFAULT_MODEL_PATH, delegate },
      runningMode: 'VIDEO',
      numFaces: 2,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });

  let landmarker: Awaited<ReturnType<typeof build>>;
  const preferred = options.delegate ?? 'GPU';
  try {
    landmarker = await build(preferred);
  } catch (error) {
    if (preferred === 'CPU') throw error;
    landmarker = await build('CPU');
  }

  let lastTimestamp = -1;
  return {
    detect(video, timestampMs) {
      // MediaPipe requires strictly increasing timestamps.
      const timestamp = timestampMs > lastTimestamp ? timestampMs : lastTimestamp + 1;
      lastTimestamp = timestamp;
      return fromMediaPipe(landmarker.detectForVideo(video, timestamp), options);
    },
    close() {
      landmarker.close();
    },
  };
}
