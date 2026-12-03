/**
 * Browser example. In your own app the import is:
 *   import { mountFaceScanner } from '@fegig-tech/facescanner-web';
 */
import {
  type ScanMode,
  type WebFaceScanner,
  type WebScanResult,
  createMediaPipeDetector,
  mountFaceScanner,
} from '../../src/web';
import { type SimulatedPerson, createSimulatedPerson } from './person';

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
let person: SimulatedPerson | null = null;
simulate.checked = params.has('simulate');
const seed = params.get('seed');
const RESULT_DELAY_MS = 1500;

/** Take the scanner off the page, and the drawn person with it. */
function tearDown(): void {
  scanner?.destroy();
  scanner = null;
  person?.stop();
  person = null;
}

function showResult(result: WebScanResult): void {
  tearDown();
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
  tearDown();
  resultPanel.classList.remove('shown');
  scanHost.style.display = 'flex';
  for (const button of modeButtons) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));

  // A drawn person who does what the scanner asks: a stream and a detector in one.
  const stand = simulate.checked ? createSimulatedPerson(() => scanner?.session.engine.getSnapshot() ?? null) : null;
  person = stand;
  scanner = mountFaceScanner(scanHost, {
    mode,
    // `?seed=…` repeats the same random order of actions, for comparing two runs.
    ...(seed ? { seed } : {}),
    onComplete: (result) => {
      // Leave "All done" on screen for a moment before swapping to the result.
      const finished = scanner;
      setTimeout(() => {
        if (scanner === finished) showResult(result);
      }, RESULT_DELAY_MS);
    },
    onFailure: (failure) => console.warn('scan failed', failure),
    onError: (error) => console.error(error),
    onEvent: (event) => console.debug('[facescanner]', event),
    // In production, send the result to your backend here and resolve with its verdict:
    // verify: async (result) => (await api.verify(result)).ok,
    ...(stand ? { stream: stand.stream, detector: stand.detector } : {}),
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
