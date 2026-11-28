import type { FaceObservation } from '../core/types';

/**
 * Adapter for Google ML Kit face detection as exposed by
 * `react-native-vision-camera-face-detector`.
 *
 * This file is deliberately free of React Native imports so the conversion
 * can be unit tested in Node.
 */

/** The fields of the detector's `Face` that the scanner reads. */
export interface MLKitFace {
  bounds: { x: number; y: number; width: number; height: number };
  yawAngle: number;
  pitchAngle: number;
  rollAngle: number;
  leftEyeOpenProbability?: number;
  rightEyeOpenProbability?: number;
  smilingProbability?: number;
  trackingId?: number;
}

export interface MLKitAdapterOptions {
  /**
   * +1 when a positive yaw means the user turned to their own left, -1 when it
   * means their right. See `defaultYawSign`.
   */
  yawSign: 1 | -1;
  /** Camera frame size in pixels, when known. Only used if bounds arrive in pixels. */
  frameWidth?: number;
  frameHeight?: number;
}

/**
 * ML Kit reports yaw relative to the image it analyses: positive when the
 * face turns towards that image's right, which is the user's own left as long
 * as the image is not mirrored.
 *
 * - Android: frames reach ML Kit rotated but not mirrored. Confirmed against a
 *   production app.
 * - iOS: VisionCamera mirrors front-camera frames (`isMirrored`, on by default
 *   and pinned by the scanner) and the detector plugin tags them as mirrored,
 *   so ML Kit undoes the mirror and analyses the true image too. This follows
 *   from the two libraries' source; it has not been checked on a device.
 *
 * Both platforms therefore share one sign. If "turn left" completes when you
 * turn right on your device, pass `invertYaw` to the scanner.
 */
export function defaultYawSign(_platform: string): 1 | -1 {
  return 1;
}

/**
 * Detection options the scanner needs.
 *
 * `autoMode` with the default 1x1 window makes the plugin return bounds as
 * fractions of the upright frame on both platforms, which is what the engine
 * expects. Without it Android returns upright pixels and iOS returns sensor
 * (landscape) pixels.
 */
export function detectionOptions(performanceMode: 'fast' | 'accurate' = 'accurate') {
  return {
    performanceMode,
    landmarkMode: 'all',
    contourMode: 'none',
    classificationMode: 'all',
    trackingEnabled: true,
    autoMode: true,
    cameraFacing: 'front',
  } as const;
}

/** ML Kit uses a negative value (Android) for "not computed"; anything outside 0..1 is unknown. */
function probability(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined;
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Convert one detected face. Returns null when the detector's output is not
 * usable, so a malformed frame can never reach the engine.
 */
export function fromMLKitFace(face: MLKitFace | null | undefined, options: MLKitAdapterOptions): FaceObservation | null {
  if (!face || !face.bounds) return null;
  let { x, y, width, height } = face.bounds;
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null;
  if (!finite(face.yawAngle) || !finite(face.pitchAngle) || !finite(face.rollAngle)) return null;

  // Bounds this large are pixels: the detector is running without `autoMode`
  // (older plugin, or options overridden). Scale by the upright frame.
  if (width > 1.5 || height > 1.5) {
    const { frameWidth, frameHeight } = options;
    if (!finite(frameWidth) || !finite(frameHeight) || frameWidth <= 0 || frameHeight <= 0) return null;
    const uprightWidth = Math.min(frameWidth, frameHeight);
    const uprightHeight = Math.max(frameWidth, frameHeight);
    x /= uprightWidth;
    width /= uprightWidth;
    y /= uprightHeight;
    height /= uprightHeight;
  }
  if (width <= 0 || height <= 0) return null;

  const observation: FaceObservation = {
    bounds: { x, y, width, height },
    yaw: face.yawAngle * options.yawSign,
    pitch: face.pitchAngle,
    roll: face.rollAngle,
  };
  const left = probability(face.leftEyeOpenProbability);
  const right = probability(face.rightEyeOpenProbability);
  const smile = probability(face.smilingProbability);
  if (left !== undefined) observation.leftEyeOpen = left;
  if (right !== undefined) observation.rightEyeOpen = right;
  if (smile !== undefined) observation.smile = smile;
  if (finite(face.trackingId) && face.trackingId >= 0) observation.trackingId = face.trackingId;
  return observation;
}
