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

/**
 * A 0..1 light level worked out from the camera's own exposure read-out, for
 * cameras that report it instead of handing over pixels.
 *
 * A camera lengthens its shutter and raises its ISO as the scene gets darker,
 * so the pair says how much light there is. They are combined into the
 * photographic exposure value at ISO 100 (EV100): about 2.5 in a room lit by a
 * television, 5 in a living room in the evening, 7 in an office and 14 in
 * sunlight. EV -0.5 maps to 0 and EV 16.5 to 1, which puts the default
 * `minBrightness` of 0.18 at roughly EV 2.5, where pictures turn grainy.
 *
 * `exposureSeconds` is the shutter time in seconds and `aperture` the lens
 * f-number (2 is assumed when the camera does not say). Returns null when the
 * camera did not report a usable reading.
 */
export function exposureBrightness(iso: number, exposureSeconds: number, aperture = 2): number | null {
  if (!Number.isFinite(iso) || !Number.isFinite(exposureSeconds) || iso <= 0 || exposureSeconds <= 0) return null;
  const fNumber = Number.isFinite(aperture) && aperture > 0 ? aperture : 2;
  const ev100 = Math.log2((fNumber * fNumber) / exposureSeconds) - Math.log2(iso / 100);
  return Math.min(1, Math.max(0, (ev100 + 0.5) / 17));
}

const PIXEL_SAMPLES = 600;

/**
 * Mean luminance (0..1) of packed colour pixels in any byte order.
 *
 * `format` names the bytes of one pixel in order, the way image libraries do:
 * 'RGBA', 'BGRA', 'ARGB', 'XRGB', 'RGB', 'BGR' and so on ('A' and 'X' are
 * skipped). A few hundred pixels spread over the picture are sampled. Returns
 * null for an empty buffer or a format that does not say where red, green and
 * blue are.
 */
export function pixelBrightness(pixels: ArrayLike<number>, format: string): number | null {
  const layout = typeof format === 'string' ? format.toUpperCase() : '';
  const red = layout.indexOf('R');
  const green = layout.indexOf('G');
  const blue = layout.indexOf('B');
  const stride = layout.length;
  if (red < 0 || green < 0 || blue < 0 || stride < 3 || stride > 4) return null;
  const count = Math.floor(pixels.length / stride);
  if (count === 0) return null;
  const step = Math.max(1, Math.floor(count / PIXEL_SAMPLES));
  let total = 0;
  let sampled = 0;
  for (let pixel = 0; pixel < count; pixel += step) {
    const at = pixel * stride;
    total += 0.299 * Number(pixels[at + red]) + 0.587 * Number(pixels[at + green]) + 0.114 * Number(pixels[at + blue]);
    sampled += 1;
  }
  return Number.isFinite(total) && sampled > 0 ? total / sampled / 255 : null;
}
