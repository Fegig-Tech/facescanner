import type { FaceObservation } from '../core/types';

/**
 * Adapter for Google ML Kit face detection as exposed by
 * `react-native-vision-camera-face-detector` (v2, for VisionCamera v5).
 *
 * This file is deliberately free of React Native imports so the conversion
 * can be unit tested in Node.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The fields of the detector's `Face` that the scanner reads. */
export interface MLKitFace {
  bounds: Box;
  yawAngle: number;
  pitchAngle: number;
  rollAngle: number;
  leftEyeOpenProbability?: number;
  rightEyeOpenProbability?: number;
  smilingProbability?: number;
  trackingId?: number;
  /** Size of the image the detector analysed. Only used when no `project` is given. */
  frameWidth?: number;
  frameHeight?: number;
}

export interface MLKitAdapterOptions {
  /**
   * +1 when a positive yaw means the user turned to their own left, -1 when it
   * means their right. See `defaultYawSign`.
   */
  yawSign: 1 | -1;
  /**
   * Turns the detector's bounds into fractions (0..1) of the area the user can
   * see. Build one with `viewProjection`. Returning null drops the face.
   *
   * Without it the bounds are divided by the face's own `frameWidth` and
   * `frameHeight`, which is only right when the detector reports upright image
   * coordinates (Android without `autoMode`).
   */
  project?: (bounds: Box) => Box | null;
}

/**
 * ML Kit reports yaw relative to the image it analyses: positive when the
 * face turns towards that image's right, which is the user's own left as long
 * as the image is not mirrored.
 *
 * - Android: the detector reads the sensor image, rotated upright and never
 *   mirrored. Checked on a phone.
 * - iOS: the detector tells ML Kit the front camera's image is mirrored, so ML
 *   Kit analyses the true image as well. This follows from the plugin's
 *   source; it has not been checked on a device.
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
 * `autoMode` makes the plugin report positions in VisionCamera's camera
 * coordinates on both platforms; the scanner then maps them onto the preview
 * with `viewProjection`. Without it Android reports upright pixels and iOS
 * reports sensor (landscape) pixels.
 *
 * Landmarks and contours are off: the scanner does not use them and they cost
 * detection time on every frame.
 */
export function detectionOptions(performanceMode: 'fast' | 'accurate' = 'accurate') {
  return {
    performanceMode,
    runClassifications: true,
    runLandmarks: false,
    runContours: false,
    trackingEnabled: true,
    autoMode: true,
    cameraFacing: 'front',
    outputResolution: 'preview',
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
 * Maps a box from camera coordinates onto the preview the user is looking at,
 * as fractions of that preview (0..1 across, 0..1 down; a face partly outside
 * the preview goes below 0 or above 1).
 *
 * `toView` is VisionCamera's `convertCameraPointToViewPoint`, which already
 * accounts for the sensor's rotation, mirroring and how the preview is scaled
 * and cropped. `viewWidth` and `viewHeight` are the preview's layout size in
 * points.
 */
export function viewProjection(
  toView: (point: { x: number; y: number }) => { x: number; y: number },
  viewWidth: number,
  viewHeight: number,
): (bounds: Box) => Box | null {
  return (bounds) => {
    if (!(viewWidth > 0) || !(viewHeight > 0)) return null;
    // Rotation is always a multiple of 90 degrees, so two opposite corners are enough.
    const a = toView({ x: bounds.x, y: bounds.y });
    const b = toView({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
    if (!a || !b || !finite(a.x) || !finite(a.y) || !finite(b.x) || !finite(b.y)) return null;
    return {
      x: Math.min(a.x, b.x) / viewWidth,
      y: Math.min(a.y, b.y) / viewHeight,
      width: Math.abs(b.x - a.x) / viewWidth,
      height: Math.abs(b.y - a.y) / viewHeight,
    };
  };
}

/**
 * Convert one detected face. Returns null when the detector's output is not
 * usable, so a malformed frame can never reach the engine.
 */
export function fromMLKitFace(face: MLKitFace | null | undefined, options: MLKitAdapterOptions): FaceObservation | null {
  if (!face) return null;
  const raw = face.bounds;
  if (!raw) return null;
  if (!finite(raw.x) || !finite(raw.y) || !finite(raw.width) || !finite(raw.height)) return null;
  const yawAngle = face.yawAngle;
  const pitchAngle = face.pitchAngle;
  const rollAngle = face.rollAngle;
  if (!finite(yawAngle) || !finite(pitchAngle) || !finite(rollAngle)) return null;

  let bounds: Box | null;
  if (options.project) {
    bounds = options.project({ x: raw.x, y: raw.y, width: raw.width, height: raw.height });
  } else {
    const frameWidth = face.frameWidth;
    const frameHeight = face.frameHeight;
    if (!finite(frameWidth) || !finite(frameHeight) || frameWidth <= 0 || frameHeight <= 0) return null;
    bounds = {
      x: raw.x / frameWidth,
      y: raw.y / frameHeight,
      width: raw.width / frameWidth,
      height: raw.height / frameHeight,
    };
  }
  if (!bounds) return null;
  if (!finite(bounds.x) || !finite(bounds.y) || !finite(bounds.width) || !finite(bounds.height)) return null;
  if (bounds.width <= 0 || bounds.height <= 0) return null;

  const observation: FaceObservation = {
    bounds,
    yaw: yawAngle * options.yawSign,
    pitch: pitchAngle,
    roll: rollAngle,
  };
  const left = probability(face.leftEyeOpenProbability);
  const right = probability(face.rightEyeOpenProbability);
  const smile = probability(face.smilingProbability);
  if (left !== undefined) observation.leftEyeOpen = left;
  if (right !== undefined) observation.rightEyeOpen = right;
  if (smile !== undefined) observation.smile = smile;
  const trackingId = face.trackingId;
  if (finite(trackingId) && trackingId >= 0) observation.trackingId = trackingId;
  return observation;
}
