/**
 * Brightness estimation from raw pixels. Pure, so both platforms and the tests
 * share it.
 */

const SAMPLES = 400;

/**
 * Mean luminance (0..1) of a greyscale (luma) plane, or null when the buffer
 * is too small to trust.
 *
 * `bytes` is a camera frame whose first `width * height` bytes are luma, which
 * is how YUV frames are laid out. The middle 60% of the rows are sampled: that
 * is where the face is, whichever way up the sensor delivers the image, and it
 * keeps a bright window or lamp at the edge of the shot from deciding the
 * result. Sampling a few hundred pixels keeps this far cheaper than a pass over
 * the frame.
 */
export function lumaBrightness(bytes: ArrayLike<number>, width: number, height: number): number | null {
  const plane = Math.floor(width) * Math.floor(height);
  if (!Number.isFinite(plane) || plane < SAMPLES || bytes.length < plane) return null;
  const start = Math.floor(plane * 0.2);
  const span = Math.floor(plane * 0.6);
  // A step that is not a multiple of the row length, so samples spread across columns too.
  const step = Math.max(1, Math.floor(span / SAMPLES) | 1);
  let total = 0;
  let count = 0;
  for (let index = start; index < start + span; index += step) {
    total += Number(bytes[index]);
    count += 1;
  }
  if (count === 0 || !Number.isFinite(total)) return null;
  return total / count / 255;
}

/**
 * Mean luminance (0..1) of RGBA pixels, as returned by a canvas
 * (`getImageData().data`). Returns null for an empty buffer.
 */
export function rgbaBrightness(pixels: ArrayLike<number>): number | null {
  const count = Math.floor(pixels.length / 4);
  if (count === 0) return null;
  let total = 0;
  for (let index = 0; index < count * 4; index += 4) {
    total += 0.299 * Number(pixels[index]) + 0.587 * Number(pixels[index + 1]) + 0.114 * Number(pixels[index + 2]);
  }
  return Number.isFinite(total) ? total / count / 255 : null;
}
