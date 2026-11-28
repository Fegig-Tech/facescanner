import type { FaceObservation, Guidance, Thresholds } from './types';

/** Used until an adapter reports the real frame shape. 4:3 is the usual camera analysis stream. */
export const DEFAULT_FRAME_ASPECT = 4 / 3;

/** Height / width of the head-shaped oval the built-in scanners draw. */
export const DEFAULT_PREVIEW_ASPECT = 1.3;

/** Where the face sits relative to the oval the user is looking at. */
export interface Placement {
  /** Face width as a fraction of the oval's width. */
  width: number;
  /**
   * How far the face centre is from the oval's centre: 0 at the centre, 0.5 on
   * the oval's edge. Sideways distance counts against the oval's width and
   * up/down distance against its height, so the tolerance is itself an oval.
   */
  offset: number;
  /** Face centre in frame coordinates (0..1). */
  cx: number;
  cy: number;
  /**
   * The face centre's signed distance from the oval's centre, across and down:
   * 0 at the centre, -0.5 on the left or top edge, 0.5 on the right or bottom.
   */
  dx: number;
  dy: number;
}

/**
 * Converts frame-relative bounds into measurements relative to the oval.
 *
 * The oval shows the centre of the camera frame, scaled to fill it ("cover").
 * Both aspects are height divided by width: `frameAspect` of the upright
 * camera frame (4/3 for a portrait phone stream, 0.75 or 0.5625 for a
 * landscape webcam) and `previewAspect` of the oval (1 for a circle).
 *
 * A frame taller than the oval fills its width and is cropped top and bottom;
 * a wider frame fills its height and is cropped at the sides.
 */
export function measure(
  face: FaceObservation,
  frameAspect: number = DEFAULT_FRAME_ASPECT,
  previewAspect = 1,
): Placement {
  const frame = Number.isFinite(frameAspect) && frameAspect > 0 ? frameAspect : DEFAULT_FRAME_ASPECT;
  const preview = Number.isFinite(previewAspect) && previewAspect > 0 ? previewAspect : 1;
  /** How much of the frame's width the oval shows. */
  const visible = frame >= preview ? 1 : frame / preview;
  const cx = face.bounds.x + face.bounds.width / 2;
  const cy = face.bounds.y + face.bounds.height / 2;
  const acrossWidth = (cx - 0.5) / visible;
  const acrossHeight = ((cy - 0.5) * frame) / visible / preview;
  return {
    width: face.bounds.width / visible,
    offset: Math.hypot(acrossWidth, acrossHeight),
    cx,
    cy,
    dx: acrossWidth,
    dy: acrossHeight,
  };
}

export type PlacementIssue = Extract<Guidance, 'center_face' | 'move_closer' | 'move_back'>;

/**
 * What is wrong with the framing, or null when it is fine.
 *
 * `slack` above 1 loosens every limit by that factor. It gives hysteresis once
 * the face is aligned (so guidance does not flicker at the edge) and room for
 * the face box to shift while the head turns during an action.
 */
export function placementIssue(placement: Placement, thresholds: Thresholds, slack = 1): PlacementIssue | null {
  if (placement.offset > thresholds.centerTolerance * slack) return 'center_face';
  if (placement.width < thresholds.minFaceWidth / slack) return 'move_closer';
  if (placement.width > thresholds.maxFaceWidth * slack) return 'move_back';
  return null;
}

/** True when the box has area and the box and angles are finite. Optional readings are handled by `cleanFace`. */
export function isUsableFace(face: FaceObservation | null | undefined): face is FaceObservation {
  if (!face || !face.bounds) return false;
  const { x, y, width, height } = face.bounds;
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0 &&
    Number.isFinite(face.yaw) &&
    Number.isFinite(face.pitch) &&
    Number.isFinite(face.roll)
  );
}

function probability(value: unknown): number | undefined {
  // NaN fails both comparisons, so it is dropped along with anything out of range.
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : undefined;
}

/**
 * A copy whose optional readings are either a real probability or absent.
 * Detectors differ in how they say "not computed" (NaN, -1, null); none of
 * those may be mistaken for a reading.
 */
export function cleanFace(face: FaceObservation): FaceObservation {
  const clean: FaceObservation = { bounds: face.bounds, yaw: face.yaw, pitch: face.pitch, roll: face.roll };
  const left = probability(face.leftEyeOpen);
  const right = probability(face.rightEyeOpen);
  const smile = probability(face.smile);
  if (left !== undefined) clean.leftEyeOpen = left;
  if (right !== undefined) clean.rightEyeOpen = right;
  if (smile !== undefined) clean.smile = smile;
  if (typeof face.trackingId === 'number' && Number.isFinite(face.trackingId)) clean.trackingId = face.trackingId;
  return clean;
}

/** The largest face, and whether another face is big enough to count as a second person. */
export function pickPrimary(
  faces: readonly FaceObservation[],
  secondaryFaceRatio: number,
): { primary: FaceObservation | null; crowded: boolean } {
  let primary: FaceObservation | null = null;
  let primaryArea = 0;
  for (const face of faces) {
    const area = face.bounds.width * face.bounds.height;
    if (area > primaryArea) {
      primary = face;
      primaryArea = area;
    }
  }
  if (!primary) return { primary: null, crowded: false };
  let crowded = false;
  for (const face of faces) {
    if (face !== primary && face.bounds.width >= primary.bounds.width * secondaryFaceRatio) {
      crowded = true;
      break;
    }
  }
  return { primary, crowded };
}
