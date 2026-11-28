/**
 * Browser example. In your own app the import is:
 *   import { mountFaceScanner } from '@fegig-tech/facescanner-web';
 */
import {
  type FaceObservation,
  type LivenessAction,
  type ScanMode,
  type ScanSnapshot,
  type WebFaceDetector,
  type WebFaceScanner,
  type WebScanResult,
  createMediaPipeDetector,
  mountFaceScanner,
} from '../../src/web';

const params = new URLSearchParams(location.search);
const scanHost = document.getElementById('scan') as HTMLElement;
const resultPanel = document.getElementById('result') as HTMLElement;
const verdict = document.getElementById('verdict') as HTMLElement;
const photos = document.getElementById('photos') as HTMLElement;
const summary = document.getElementById('summary') as HTMLElement;
const simulate = document.getElementById('simulate') as HTMLInputElement;
const modeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('nav button[data-mode]'));

let mode: ScanMode = (params.get('mode') as ScanMode) || 'authenticate';
let scanner: WebFaceScanner | null = null;
simulate.checked = params.has('simulate');

/**
 * A scripted "person" for trying the flow without a camera: it reads what the
 * scanner is asking for and produces the face readings a real person would.
 */
function simulatedDetector(getSnapshot: () => ScanSnapshot): WebFaceDetector {
  let action: LivenessAction | null = null;
  let since = 0;
  const neutral = (): FaceObservation => ({
    bounds: { x: 0.3, y: 0.24, width: 0.4, height: 0.52 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    leftEyeOpen: 0.95,
    rightEyeOpen: 0.95,
    smile: 0.05,
  });
  return {
    detect(_video, now) {
      const snapshot = getSnapshot();
      const face = neutral();
      const asking = snapshot.status === 'challenge' && snapshot.guidance !== 'action_passed' ? snapshot.action : null;
      const holding = snapshot.status === 'capturing' && snapshot.action !== null;
      if (asking !== action && !holding) {
        action = asking;
        since = now;
      }
      if (!action) return [face];
      const t = now - since;
      const swing = Math.min(1, Math.max(0, (t - 700) / 350));
      if (action === 'blink' && t > 700 && t < 900) face.leftEyeOpen = face.rightEyeOpen = 0.04;
      else if (action === 'smile' && t > 700) face.smile = 0.92;
      else if (action === 'turn_left') face.yaw = 27 * swing;
      else if (action === 'turn_right') face.yaw = -27 * swing;
      else if (action === 'look_up') face.pitch = 20 * swing;
      else if (action === 'look_down') face.pitch = -20 * swing;
      else if (action === 'nod') face.pitch = t > 700 && t < 1000 ? -16 : 0;
      return [face];
    },
    close() {},
  };
}

/** A blank stream so the simulated run needs no camera permission. */
function blankStream(): MediaStream {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext('2d') as CanvasRenderingContext2D;
  const paint = () => {
    // Mid-brightness, so the scanner's light check is satisfied.
    context.fillStyle = `hsl(${(performance.now() / 40) % 360} 30% 45%)`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    requestAnimationFrame(paint);
  };
  paint();
  return canvas.captureStream(30);
}

function showResult(result: WebScanResult): void {
  scanner?.destroy();
  scanner = null;
  scanHost.style.display = 'none';
  resultPanel.classList.add('shown');
  verdict.textContent = `${result.mode} complete in ${(result.durationMs / 1000).toFixed(1)}s`;
  photos.replaceChildren(
    ...result.photos.map((photo) => {
      const figure = document.createElement('figure');
      const image = document.createElement('img');
      image.src = photo.url;
      image.alt = photo.action ?? 'frontal';
      figure.append(image, photo.action ?? 'frontal');
      return figure;
    }),
  );
  const { photos: _photos, selfie: _selfie, ...facts } = result;
  summary.textContent = JSON.stringify(facts, null, 2);
}

function start(): void {
  scanner?.destroy();
  resultPanel.classList.remove('shown');
  scanHost.style.display = 'flex';
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));

  const simulated = simulate.checked;
  scanner = mountFaceScanner(scanHost, {
    mode,
    onComplete: showResult,
    onFailure: (failure) => console.warn('scan failed', failure),
    onError: (error) => console.error(error),
    onEvent: (event) => console.debug('[facescanner]', event),
    // In production, send the result to your backend here and resolve with its verdict:
    // verify: async (result) => (await api.verify(result)).ok,
    ...(simulated
      ? {
          stream: blankStream(),
          detector: () => Promise.resolve(simulatedDetector(() => scanner!.session.engine.getSnapshot())),
        }
      : {}),
  });
}

for (const button of modeButtons) {
  button.addEventListener('click', () => {
    mode = button.dataset.mode as ScanMode;
    start();
  });
}
simulate.addEventListener('change', start);
(document.getElementById('again') as HTMLButtonElement).addEventListener('click', start);

/**
 * `?selftest=<image url>` loads MediaPipe and prints what the adapter reads
 * from a still photo. Used to check the integration without a camera.
 */
async function selfTest(imageUrl: string): Promise<void> {
  const report = (data: unknown) => {
    document.body.replaceChildren(Object.assign(document.createElement('pre'), { id: 'selftest', textContent: JSON.stringify(data, null, 2) }));
  };
  try {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.src = imageUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = canvas.captureStream(15);
    const draw = (flip: boolean) => {
      context.save();
      if (flip) {
        context.translate(canvas.width, 0);
        context.scale(-1, 1);
      }
      context.drawImage(image, 0, 0);
      context.restore();
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
    draw(false);
    await video.play();
    const detector = await createMediaPipeDetector();
    await settle();
    const upright = detector.detect(video, performance.now());
    draw(true);
    await settle();
    const mirrored = detector.detect(video, performance.now());
    detector.close();
    report({ ok: true, frame: [video.videoWidth, video.videoHeight], upright, mirrored });
  } catch (error) {
    report({ ok: false, error: String(error) });
  }
}

const testImage = params.get('selftest');
if (params.has('probe')) void import('./probe').then((module) => module.probe());
else if (testImage) void selfTest(testImage);
else start();
