/**
 * Checks the web adapter's sense of direction against real photographs.
 * Open  http://localhost:5173/?probe  after `npm run example:web`.
 *
 * The adapter reads head angles from MediaPipe's face transform matrix. This
 * page compares its answer with evidence that does not use the matrix at all:
 * where the nose tip sits between the edges of the face, and which edge is
 * nearer the camera. In an ordinary (un-mirrored) photo, a nose towards the
 * image's right means the person turned to their own left, which the scanner
 * calls positive yaw; a nose towards the top means looking up, positive pitch.
 */
import { DEFAULT_MODEL_PATH, DEFAULT_WASM_PATH, fromMediaPipe } from '../../src/web';

// MediaPipe face mesh landmark indices.
const NOSE_TIP = 1;
const EDGE_IMAGE_LEFT = 234;
const EDGE_IMAGE_RIGHT = 454;
const FOREHEAD = 10;
const CHIN = 152;

const SEARCHES = [
  'portrait three-quarter view face',
  'profile portrait photograph man',
  'woman looking to the side portrait photograph',
  'portrait looking up face photograph',
  'portrait looking down face photograph',
  'headshot turned head',
];

interface Reading {
  url: string;
  yaw: number;
  pitch: number;
  /** Nose position between the face edges: positive = towards the image's right. */
  noseAcross: number;
  /** Positive = the image-left edge of the face is nearer the camera (nose swung right). */
  depthAcross: number;
  /** Positive = nose towards the top of the face. */
  noseUp: number;
  /** Positive = chin nearer the camera than the forehead (looking up). */
  depthUp: number;
}

async function commonsImages(search: string, limit: number): Promise<string[]> {
  const api =
    'https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*' +
    `&generator=search&gsrnamespace=6&gsrlimit=${limit}&gsrsearch=${encodeURIComponent(`${search} filetype:bitmap`)}` +
    '&prop=imageinfo&iiprop=url&iiurlwidth=640';
  const response = await fetch(api);
  const data = (await response.json()) as { query?: { pages?: Record<string, { imageinfo?: Array<{ thumburl?: string }> }> } };
  const pages = Object.values(data.query?.pages ?? {});
  return pages.map((page) => page.imageinfo?.[0]?.thumburl).filter((url): url is string => typeof url === 'string');
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`could not load ${url}`));
    image.src = url;
  });
}

const agree = (a: number, b: number) => Math.sign(a) === Math.sign(b);

export async function probe(): Promise<void> {
  const out = document.createElement('pre');
  out.id = 'probe';
  out.textContent = 'Loading MediaPipe…';
  document.body.replaceChildren(out);
  try {
    const { FaceLandmarker, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(DEFAULT_WASM_PATH);
    const landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: DEFAULT_MODEL_PATH },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });

    const urls = new Set<string>();
    for (const search of SEARCHES) for (const url of await commonsImages(search, 12)) urls.add(url);
    out.textContent = `Checking ${urls.size} photographs…`;

    const readings: Reading[] = [];
    for (const url of urls) {
      try {
        const image = await loadImage(url);
        const result = landmarker.detect(image);
        const face = fromMediaPipe(result)[0];
        const points = result.faceLandmarks?.[0];
        if (!face || !points) continue;
        const [nose, left, right, top, chin] = [NOSE_TIP, EDGE_IMAGE_LEFT, EDGE_IMAGE_RIGHT, FOREHEAD, CHIN].map((i) => points[i]);
        if (!nose || !left || !right || !top || !chin) continue;
        readings.push({
          url,
          yaw: face.yaw,
          pitch: face.pitch,
          noseAcross: (nose.x - (left.x + right.x) / 2) / (right.x - left.x),
          depthAcross: right.z - left.z,
          noseUp: ((top.y + chin.y) / 2 - nose.y) / (chin.y - top.y),
          depthUp: top.z - chin.z,
        });
      } catch {
        // Not every search result is a usable photograph.
      }
    }
    landmarker.close();

    // Only clear turns count: near-frontal faces say nothing about direction.
    const turned = readings.filter((r) => Math.abs(r.yaw) >= 15);
    const tilted = readings.filter((r) => Math.abs(r.pitch) >= 12);
    const round = (value: number) => Math.round(value * 100) / 100;
    const report = {
      facesFound: readings.length,
      yaw: {
        clearTurns: turned.length,
        agreesWithNosePosition: turned.filter((r) => agree(r.yaw, r.noseAcross)).length,
        agreesWithDepth: turned.filter((r) => agree(r.yaw, r.depthAcross)).length,
        toOwnLeft: turned.filter((r) => r.yaw > 0).length,
        toOwnRight: turned.filter((r) => r.yaw < 0).length,
      },
      pitch: {
        clearTilts: tilted.length,
        agreesWithDepth: tilted.filter((r) => agree(r.pitch, r.depthUp)).length,
        up: tilted.filter((r) => r.pitch > 0).length,
        down: tilted.filter((r) => r.pitch < 0).length,
      },
      samples: [...turned, ...tilted.filter((r) => !turned.includes(r))].slice(0, 14).map((r) => ({
        yaw: round(r.yaw),
        noseAcross: round(r.noseAcross),
        depthAcross: round(r.depthAcross),
        pitch: round(r.pitch),
        depthUp: round(r.depthUp),
        url: r.url,
      })),
    };
    out.textContent = JSON.stringify(report, null, 2);
    out.dataset.done = 'true';
  } catch (error) {
    out.textContent = JSON.stringify({ error: String(error) });
    out.dataset.done = 'true';
  }
}
