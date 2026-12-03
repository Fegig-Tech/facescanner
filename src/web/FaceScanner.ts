import { resolveConfig } from '../core/config';
import { rgbaBrightness } from '../core/light';
import { ScanSession } from '../core/session';
import {
  type ScannerStringOverrides,
  type ScannerStrings,
  guidanceText,
  resolveStrings,
  stepCounterText,
} from '../core/strings';
import type {
  FaceObservation,
  ScanSnapshot,
  LiveReading,
  LivenessAction,
  LivenessConfig,
  ScanEvent,
  ScanFailure,
  ScanResult,
} from '../core/types';
import { type MediaPipeDetectorOptions, type WebFaceDetector, createMediaPipeDetector } from './mediapipe';

/** A photo held in memory. Revoke `url` when you are done with it. */
export interface WebPhoto {
  blob: Blob;
  /** An object URL for the blob, ready for `<img src>`. */
  url: string;
  width: number;
  height: number;
}

export type WebScanResult = ScanResult<WebPhoto>;

export interface WebTheme {
  background: string;
  text: string;
  mutedText: string;
  accent: string;
  success: string;
  danger: string;
  track: string;
  onAccent: string;
  fontFamily: string;
}

export interface WebScannerOptions extends LivenessConfig {
  /** The scan (and `verify`, when given) succeeded. */
  onComplete?: (result: WebScanResult) => void;
  onFailure?: (failure: ScanFailure) => void;
  /** Shows a close button when provided. */
  onCancel?: () => void;
  onEvent?: (event: ScanEvent) => void;
  onError?: (error: Error) => void;
  /** Accept or reject the finished scan, typically by sending it to your backend. */
  verify?: (result: WebScanResult) => boolean | Promise<boolean>;
  strings?: ScannerStringOverrides;
  /** Colours and font. Unset values follow the page's light or dark preference. */
  theme?: Partial<WebTheme>;
  /** Offer "Try again" on the failure screen. Default true. */
  allowRetry?: boolean;
  /** Show the row of step markers. Default true. */
  showSteps?: boolean;
  /** How MediaPipe is loaded (self-hosted WASM/model paths, delegate, calibration). */
  mediapipe?: MediaPipeDetectorOptions;
  /** Use your own face detector instead of MediaPipe. */
  detector?: WebFaceDetector | (() => Promise<WebFaceDetector>);
  /** Use a stream you already have instead of calling getUserMedia. It is not stopped on destroy. */
  stream?: MediaStream;
  /** Extra constraints merged over `{ facingMode: 'user', width: 1280, height: 720 }`. */
  videoConstraints?: MediaTrackConstraints;
  /** JPEG quality of captured photos, 0..1. Default 0.92. */
  jpegQuality?: number;
  /**
   * Measure the brightness of the face and ask the user to find better light
   * when it is too dark or washed out. Default true.
   */
  lightCheck?: boolean;
  /**
   * Show the coach: a small face under the oval that mirrors the user's head,
   * eyes and smile, with arrows for the way to turn. Default true.
   */
  showCoach?: boolean;
  /**
   * Decorative motion: the ring's swell and breathing, the ripple, the shutter
   * flash, the text lift and drifting arrows. Default true. The ring still
   * follows the head and the coach still mirrors when this is false, and the
   * same applies when the visitor's system asks for reduced motion.
   */
  animations?: boolean;
}

export interface WebFaceScanner {
  readonly session: ScanSession<WebPhoto>;
  /** Start again from the beginning. */
  restart(): void;
  /** Stop the camera, free the detector and remove the scanner from the page. */
  destroy(): void;
}

const STYLE_ID = 'fgs-styles';
/** The ring is drawn in a box 12% larger than the oval and 100 units wide. */
const RING_BOX = 1.12;
/** Space between the oval and the ring, in those units. */
const RING_GAP = 2.6;
/** How often brightness is sampled, and the size of the downscaled sample. */
const LIGHT_INTERVAL_MS = 500;
const LIGHT_SAMPLE = 24;

const CSS = `
.fgs-root{--fgs-bg:#fafafa;--fgs-text:#111;--fgs-muted:#5f6368;--fgs-accent:#2563eb;--fgs-success:#16a34a;--fgs-danger:#dc2626;--fgs-track:#e2e5ea;--fgs-on-accent:#fff;--fgs-font:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;position:relative;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;width:100%;min-height:100%;padding:24px 16px;background:var(--fgs-bg);color:var(--fgs-text);font-family:var(--fgs-font);overflow:hidden}
@media (prefers-color-scheme:dark){.fgs-root{--fgs-bg:#0a0a0a;--fgs-text:#fff;--fgs-muted:#a3a3a3;--fgs-accent:#60a5fa;--fgs-success:#22c55e;--fgs-danger:#f87171;--fgs-track:#2a2a2a;--fgs-on-accent:#0a0a0a}}
.fgs-root *{box-sizing:border-box}
.fgs-stage{position:relative;width:min(280px,62vw,calc(40vh / var(--fgs-aspect,1.3)));aspect-ratio:1/var(--fgs-aspect,1.3);margin:30px 14px 22px}
.fgs-video{width:100%;height:100%;border-radius:50%;object-fit:cover;background:#000;transform:scaleX(-1)}
.fgs-ringbox{position:absolute;inset:-6%;width:112%;height:112%;pointer-events:none}
.fgs-ring{display:block;width:100%;height:100%}
.fgs-ring path{fill:none;stroke-width:1.8}
.fgs-track{stroke:var(--fgs-track)}
.fgs-progress{stroke:var(--fgs-accent);stroke-linecap:round;transition:stroke-dashoffset .4s ease-out,stroke .2s}
.fgs-root[data-follow=true] .fgs-progress{transition:stroke-dashoffset .16s linear,stroke .2s}
.fgs-root[data-phase=success] .fgs-progress{stroke:var(--fgs-success)}
.fgs-root[data-phase=failed] .fgs-progress{stroke:var(--fgs-danger)}
.fgs-title{margin:12px 0 0;min-height:28px;font-size:22px;line-height:28px;font-weight:700;text-align:center}
.fgs-root[data-positive=true] .fgs-title{color:var(--fgs-success)}
.fgs-subtitle{margin:8px 0 0;min-height:20px;font-size:15px;line-height:20px;color:var(--fgs-muted);text-align:center}
.fgs-steps{display:flex;gap:6px;margin-top:12px;min-height:6px}
.fgs-step{width:22px;height:6px;border-radius:3px;background:var(--fgs-track);transition:background .2s,width .2s}
.fgs-step[data-state=done]{background:var(--fgs-success)}
.fgs-step[data-state=current]{background:var(--fgs-accent);width:30px}
.fgs-panel{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px;background:var(--fgs-bg);text-align:center}
.fgs-panel[hidden]{display:none}
.fgs-panel h2{margin:0;font-size:22px;line-height:28px}
.fgs-panel p{margin:10px 0 0;font-size:16px;line-height:23px;color:var(--fgs-muted);max-width:340px}
.fgs-primary{margin-top:28px;min-width:180px;padding:14px 32px;border:0;border-radius:26px;background:var(--fgs-accent);color:var(--fgs-on-accent);font:600 16px var(--fgs-font);cursor:pointer}
.fgs-secondary{margin-top:14px;padding:6px 10px;border:0;background:none;color:var(--fgs-muted);font:500 15px var(--fgs-font);cursor:pointer}
.fgs-close{position:absolute;top:12px;left:16px;width:36px;height:36px;border:0;background:none;color:var(--fgs-text);font-size:20px;line-height:1;cursor:pointer}
.fgs-primary:focus-visible,.fgs-secondary:focus-visible,.fgs-close:focus-visible{outline:2px solid var(--fgs-accent);outline-offset:2px}
.fgs-flash{position:absolute;inset:0;border-radius:50%;background:#fff;opacity:0;pointer-events:none}
.fgs-ripple{position:absolute;inset:0;border:3px solid var(--fgs-success);border-radius:50%;opacity:0;pointer-events:none}
.fgs-check{position:absolute;left:50%;top:50%;width:34%;aspect-ratio:1;margin:-17% 0 0 -17%;display:flex;align-items:center;justify-content:center;border-radius:50%;background:var(--fgs-success);pointer-events:none}
.fgs-check[hidden]{display:none}
.fgs-check i{display:block;width:26%;height:46%;margin-top:-8%;border:solid var(--fgs-on-accent);border-width:0 3px 3px 0;transform:rotate(45deg)}
.fgs-coach{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;column-gap:10px;width:100%;max-width:200px;margin-top:-8px}
.fgs-coach-side{display:flex;align-items:center;min-width:28px}
.fgs-coach-side:first-child{justify-content:flex-end}
.fgs-coach-mid{display:flex;flex-direction:column;align-items:center}
.fgs-coach-edge{display:flex;align-items:center;justify-content:center;height:16px}
.fgs-coach-face{display:block;width:40px;height:47.2px;color:var(--fgs-muted);transition:color .2s}
.fgs-coach-face[data-tone=accent]{color:var(--fgs-accent)}
.fgs-coach-face[data-tone=success]{color:var(--fgs-success)}
.fgs-coach-face *{transform-box:fill-box;transform-origin:center}
.fgs-coach-face .fgs-mouth{transform-origin:50% 0}
.fgs-hint{display:flex;align-items:center;justify-content:center;color:var(--fgs-accent);opacity:.9}
.fgs-hint[hidden]{display:none}
.fgs-hint[data-dir=up],.fgs-hint[data-dir=down]{flex-direction:column}
.fgs-hint[data-dir=left]{--dx:-7px;--dy:0px}
.fgs-hint[data-dir=right]{--dx:7px;--dy:0px}
.fgs-hint[data-dir=up]{--dx:0px;--dy:-7px}
.fgs-hint[data-dir=down]{--dx:0px;--dy:7px}
.fgs-hint svg{display:block;width:9px;height:14px}
.fgs-hint[data-dir=right] svg{transform:rotate(180deg)}
.fgs-hint[data-dir=up] svg{transform:rotate(90deg)}
.fgs-hint[data-dir=down] svg{transform:rotate(270deg)}
.fgs-hint[data-dir=left] svg+svg,.fgs-hint[data-dir=right] svg+svg{margin-left:-4px}
.fgs-hint[data-dir=up] svg+svg,.fgs-hint[data-dir=down] svg+svg{margin-top:-4px}
.fgs-hint path{fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.fgs-root:not([data-still=true]) .fgs-hint{animation:fgs-drift 1.1s cubic-bezier(.25,.46,.45,.94) infinite}
.fgs-root:not([data-still=true]) .fgs-ringbox[data-breathing=true]{animation:fgs-breathe 1.9s ease-in-out infinite}
.fgs-ring.fgs-pop{animation:fgs-pop .45s ease-out}
.fgs-ripple.fgs-go{animation:fgs-ripple .56s cubic-bezier(.22,1,.36,1)}
.fgs-flash.fgs-go{animation:fgs-flash .36s linear}
.fgs-lift{animation:fgs-lift .22s cubic-bezier(.22,1,.36,1)}
.fgs-root:not([data-still=true]) .fgs-check:not([hidden]){animation:fgs-badge .5s cubic-bezier(.34,1.56,.64,1)}
@keyframes fgs-drift{0%{opacity:0;transform:translate(0,0)}25%{opacity:1}70%{opacity:1}100%{opacity:0;transform:translate(var(--dx),var(--dy))}}
@keyframes fgs-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.025)}}
@keyframes fgs-pop{0%{transform:scale(1)}30%{transform:scale(1.05)}65%{transform:scale(.99)}100%{transform:scale(1)}}
@keyframes fgs-ripple{0%{opacity:0;transform:scale(1)}15%{opacity:.75}100%{opacity:0;transform:scale(1.16)}}
@keyframes fgs-flash{0%{opacity:0}17%{opacity:.65}100%{opacity:0}}
@keyframes fgs-lift{0%{opacity:0;transform:translateY(8px)}100%{opacity:1;transform:none}}
@keyframes fgs-badge{0%{opacity:0;transform:scale(0)}40%{opacity:1}100%{opacity:1;transform:scale(1)}}
@media (max-height:520px){.fgs-coach{display:none}}
@media (prefers-reduced-motion:reduce){
.fgs-progress,.fgs-step,.fgs-coach-face{transition:none}
.fgs-hint,.fgs-ringbox,.fgs-ring,.fgs-ripple,.fgs-flash,.fgs-lift,.fgs-check{animation:none!important}
}
`;

const THEME_VARIABLES: Record<keyof WebTheme, string> = {
  background: '--fgs-bg',
  text: '--fgs-text',
  mutedText: '--fgs-muted',
  accent: '--fgs-accent',
  success: '--fgs-success',
  danger: '--fgs-danger',
  track: '--fgs-track',
  onAccent: '--fgs-on-accent',
  fontFamily: '--fgs-font',
};

function clamp(value: number, min: number, max: number): number {
  return value >= min ? Math.min(max, value) : min;
}

/** How the coach face is posed. Turn and tilt run -1..1, eyes, mouth and presence 0..1. */
export interface CoachPose {
  /** -1 the features sit fully to the left of the screen, 1 fully to the right. */
  turn: number;
  /** -1 fully up, 1 fully down. */
  tilt: number;
  /** 0 eyes shut, 1 wide open. */
  eyes: number;
  /** 0 a resting mouth, 1 a full smile. */
  mouth: number;
  /** 0 nobody in view, 1 a face in view. */
  presence: number;
}

export const COACH_REST: CoachPose = { turn: 0, tilt: 0, eyes: 0.12, mouth: 0, presence: 0 };

/** What the coach should look like for a reading: the user's own pose, or at rest when nobody is in view. */
export function coachTarget(live: LiveReading): CoachPose {
  if (!live.face) return COACH_REST;
  return {
    // The preview is a mirror: the user's own left is the left of the screen.
    turn: clamp(-live.yaw / 28, -1, 1),
    tilt: clamp(-live.pitch / 22, -1, 1),
    eyes: clamp((live.eyesOpen - 0.15) / 0.55, 0.12, 1),
    mouth: clamp((live.smile - 0.2) / 0.6, 0, 1),
    presence: 1,
  };
}

/** Moves `shown` a fraction of the way to `target`: quick enough to feel instant, slow enough not to jitter. */
export function easeCoach(shown: CoachPose, target: CoachPose, follow = 0.5): CoachPose {
  const next = { ...shown };
  for (const key of Object.keys(next) as Array<keyof CoachPose>) {
    const value = shown[key] + (target[key] - shown[key]) * follow;
    // Stop creeping once the change can no longer be seen.
    if (Math.abs(value - shown[key]) >= 0.004) next[key] = value;
  }
  return next;
}

/**
 * How full the ring is: the finished steps plus the share of the current one
 * the user has carried out so far. Outside a challenge only finished steps count.
 */
export function ringFill(input: {
  done: boolean;
  status: string;
  progress: number;
  stepCount: number;
  finalCapture: boolean;
  actionProgress: number;
}): number {
  if (input.done) return 1;
  if (input.status === 'challenge') {
    const parts = input.stepCount + (input.finalCapture ? 1 : 0);
    if (parts > 0) return clamp(input.progress + input.actionProgress / parts, 0, 1);
  }
  return input.progress;
}

export type HintDirection = 'left' | 'right' | 'up' | 'down';

/** Which way the head should go for an action, as seen on screen, or null for expressions. */
export function hintDirection(action: LivenessAction | null): HintDirection | null {
  switch (action) {
    // The preview is a mirror: the user's own left is the left of the screen.
    case 'turn_left':
      return 'left';
    case 'turn_right':
      return 'right';
    case 'look_up':
      return 'up';
    case 'look_down':
    case 'nod':
      return 'down';
    default:
      return null;
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgNode<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string>,
  parent?: Element,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (parent) parent.appendChild(node);
  return node;
}

/** One chevron pointing left; CSS turns it. */
function chevron(parent: Element): void {
  const svg = svgNode('svg', { viewBox: '0 0 9 14', 'aria-hidden': 'true' }, parent);
  svgNode('path', { d: 'M7 2 L2 7 L7 12' }, svg);
}

/**
 * The coach and its four possible direction hints. Everything that moves is
 * a transform or opacity on a node made once here, so a frame costs no layout.
 */
function buildCoach() {
  const node = el('div', 'fgs-coach');
  node.setAttribute('aria-hidden', 'true');
  const left = el('div', 'fgs-coach-side', node);
  const mid = el('div', 'fgs-coach-mid', node);
  const right = el('div', 'fgs-coach-side', node);
  const above = el('div', 'fgs-coach-edge', mid);
  const hint = (dir: HintDirection, parent: Element) => {
    const holder = el('span', 'fgs-hint', parent);
    holder.dataset.dir = dir;
    holder.hidden = true;
    chevron(holder);
    chevron(holder);
    return holder;
  };
  const below = el('div', 'fgs-coach-edge', mid);
  const hints: Record<HintDirection, HTMLElement> = {
    left: hint('left', left),
    up: hint('up', above),
    right: hint('right', right),
    down: hint('down', below),
  };

  const face = svgNode('svg', { viewBox: '0 0 40 47.2', class: 'fgs-coach-face', 'aria-hidden': 'true' });
  mid.insertBefore(face, below);
  const stroke = { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' };
  // The head narrows a little as it turns, the way a turning head does.
  const head = svgNode('ellipse', { cx: '20', cy: '23.6', rx: '18.8', ry: '22.4', ...stroke }, face);
  const features = svgNode('g', {}, face);
  const eyeL = svgNode('circle', { cx: '13', cy: '19', r: '2.6', fill: 'currentColor' }, features);
  const eyeR = svgNode('circle', { cx: '27', cy: '19', r: '2.6', fill: 'currentColor' }, features);
  // The lower half of an arc: squashed it is a resting mouth, at full height a smile.
  const mouth = svgNode(
    'path',
    { d: 'M12.8 29 Q20 43 27.2 29', class: 'fgs-mouth', 'vector-effect': 'non-scaling-stroke', ...stroke },
    features,
  );

  const SHIFT = 40 * 0.13;
  let shown: CoachPose = { ...COACH_REST };
  let drawn = '';
  const apply = (pose: CoachPose): void => {
    // Redrawing only when something changed keeps idle frames free.
    const key = `${pose.turn}|${pose.tilt}|${pose.eyes}|${pose.mouth}|${pose.presence}`;
    if (key === drawn) return;
    drawn = key;
    head.style.transform = `scaleX(${1 - 0.08 * Math.abs(pose.turn)})`;
    features.style.transform = `translate(${pose.turn * SHIFT}px,${pose.tilt * SHIFT}px)`;
    eyeL.style.transform = `scaleY(${pose.eyes})`;
    eyeR.style.transform = `scaleY(${pose.eyes})`;
    mouth.style.transform = `scaleY(${0.3 + 0.7 * pose.mouth})`;
    face.style.opacity = String(0.35 + 0.65 * pose.presence);
  };
  apply(shown);

  return {
    node,
    /** Ease one step towards the user's pose. */
    follow(live: LiveReading): void {
      shown = easeCoach(shown, coachTarget(live));
      apply(shown);
    },
    /** Jump back to rest, for when no scan is running. */
    rest(): void {
      shown = { ...COACH_REST };
      apply(shown);
    },
    tone(tone: 'muted' | 'accent' | 'success'): void {
      face.dataset.tone = tone;
    },
    hint(direction: HintDirection | null): void {
      for (const name of Object.keys(hints) as HintDirection[]) hints[name].hidden = name !== direction;
    },
  };
}

/** Plays a one-shot CSS animation again, even if it is still running. */
function replay(node: Element, className: string): void {
  node.classList.remove(className);
  // Reading a layout property makes the browser notice the class was gone.
  void (node as HTMLElement).offsetWidth;
  node.classList.add(className);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: Element): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (parent) parent.appendChild(node);
  return node;
}

function pickConfig(options: WebScannerOptions): LivenessConfig {
  const config: LivenessConfig = {};
  if (options.mode !== undefined) config.mode = options.mode;
  if (options.sequence !== undefined) config.sequence = options.sequence;
  if (options.actions !== undefined) config.actions = options.actions;
  if (options.actionCount !== undefined) config.actionCount = options.actionCount;
  if (options.randomize !== undefined) config.randomize = options.randomize;
  if (options.seed !== undefined) config.seed = options.seed;
  if (options.sessionId !== undefined) config.sessionId = options.sessionId;
  if (options.captureActions !== undefined) config.captureActions = options.captureActions;
  if (options.finalCapture !== undefined) config.finalCapture = options.finalCapture;
  if (options.previewAspect !== undefined) config.previewAspect = options.previewAspect;
  if (options.substituteOnTimeout !== undefined) config.substituteOnTimeout = options.substituteOnTimeout;
  if (options.maxTimeouts !== undefined) config.maxTimeouts = options.maxTimeouts;
  if (options.maxRestarts !== undefined) config.maxRestarts = options.maxRestarts;
  if (options.thresholds !== undefined) config.thresholds = options.thresholds;
  if (options.timing !== undefined) config.timing = options.timing;
  return config;
}

/** Which message a camera start-up error deserves. */
function cameraProblem(error: unknown, strings: ScannerStrings): { title: string; message: string } {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return { title: strings.permissionTitle, message: strings.permissionMessage };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { title: strings.cameraErrorTitle, message: strings.noCamera };
  }
  return { title: strings.cameraErrorTitle, message: error instanceof Error ? error.message : String(error) };
}

/**
 * Mount the scanner into `container` and start the camera.
 *
 * ```ts
 * const scanner = mountFaceScanner(document.getElementById('scan')!, {
 *   mode: 'authenticate',
 *   onComplete: (result) => upload(result.selfie!.blob),
 * });
 * // later: scanner.destroy();
 * ```
 */
export function mountFaceScanner(container: HTMLElement, options: WebScannerOptions = {}): WebFaceScanner {
  const strings = resolveStrings(options.strings);
  const allowRetry = options.allowRetry ?? true;
  const showSteps = options.showSteps ?? true;
  const showCoach = options.showCoach ?? true;
  const decorative = options.animations ?? true;
  const config = pickConfig(options);
  /** Height / width of the oval. */
  const aspect = resolveConfig(config).previewAspect;

  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  const root = el('div', 'fgs-root', container);
  root.style.setProperty('--fgs-aspect', String(aspect));
  if (!decorative) root.dataset.still = 'true';
  if (options.theme) {
    for (const key of Object.keys(options.theme) as Array<keyof WebTheme>) {
      const value = options.theme[key];
      if (value) root.style.setProperty(THEME_VARIABLES[key], value);
    }
  }

  const stage = el('div', 'fgs-stage', root);
  const video = el('video', 'fgs-video', stage);
  video.muted = true;
  video.autoplay = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');

  const svgNs = SVG_NS;
  // The box breathes and the ring inside it swells, so the two do not fight over one transform.
  const ringBox = el('div', 'fgs-ringbox', stage);
  const ring = document.createElementNS(svgNs, 'svg');
  ring.setAttribute('class', 'fgs-ring');
  ring.setAttribute('viewBox', `0 0 100 ${100 * aspect}`);
  ring.setAttribute('role', 'progressbar');
  ring.setAttribute('aria-valuemin', '0');
  ring.setAttribute('aria-valuemax', '100');
  // An oval that starts at the top and runs clockwise, a fixed gap outside the video.
  const centreY = 50 * aspect;
  const radiusX = 50 / RING_BOX + RING_GAP;
  const radiusY = centreY / RING_BOX + RING_GAP;
  const outline =
    `M50 ${centreY - radiusY} A${radiusX} ${radiusY} 0 0 1 50 ${centreY + radiusY} ` +
    `A${radiusX} ${radiusY} 0 0 1 50 ${centreY - radiusY}`;
  const arc = (className: string) => {
    const node = document.createElementNS(svgNs, 'path');
    node.setAttribute('class', className);
    node.setAttribute('d', outline);
    // Lets progress be expressed as 0..100 whatever the real length is.
    node.setAttribute('pathLength', '100');
    ring.appendChild(node);
    return node;
  };
  arc('fgs-track');
  const progress = arc('fgs-progress');
  progress.setAttribute('stroke-dasharray', '100');
  ringBox.appendChild(ring);

  const flash = el('div', 'fgs-flash', stage);
  const ripple = el('div', 'fgs-ripple', stage);
  const check = el('div', 'fgs-check', stage);
  check.hidden = true;
  check.setAttribute('aria-hidden', 'true');
  el('i', '', check);

  const coach = buildCoach();
  if (showCoach) root.appendChild(coach.node);

  const title = el('p', 'fgs-title', root);
  title.setAttribute('role', 'status');
  title.setAttribute('aria-live', 'polite');
  const subtitle = el('p', 'fgs-subtitle', root);
  const steps = el('div', 'fgs-steps', root);
  steps.setAttribute('aria-hidden', 'true');

  const panel = el('div', 'fgs-panel', root);
  const panelTitle = el('h2', '', panel);
  const panelMessage = el('p', '', panel);
  const primary = el('button', 'fgs-primary', panel);
  primary.type = 'button';
  const secondary = el('button', 'fgs-secondary', panel);
  secondary.type = 'button';
  secondary.textContent = strings.cancel;
  secondary.hidden = !options.onCancel;
  secondary.addEventListener('click', () => options.onCancel?.());

  if (options.onCancel) {
    const close = el('button', 'fgs-close', root);
    close.type = 'button';
    close.setAttribute('aria-label', strings.cancel);
    close.textContent = '✕';
    close.addEventListener('click', () => options.onCancel?.());
  }

  let destroyed = false;
  let stream: MediaStream | null = null;
  let ownsStream = false;
  let detector: WebFaceDetector | null = null;
  let lastFrameTime = -1;
  let lightCheck = options.lightCheck ?? true;
  let lastLightAt = -LIGHT_INTERVAL_MS;
  const lightCanvas = document.createElement('canvas');
  lightCanvas.width = LIGHT_SAMPLE;
  lightCanvas.height = LIGHT_SAMPLE;
  /** A start-up message: loading, or a camera problem with a retry. */
  let overlay: { title: string; message: string; action: string | null } | null = {
    title: strings.loadingCamera,
    message: '',
    action: null,
  };

  const capture = async (): Promise<WebPhoto> => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('The camera is not ready');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not read the camera frame');
    // The preview is mirrored for the user; the photo is the true image.
    context.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', options.jpegQuality ?? 0.92),
    );
    if (!blob) throw new Error('Could not encode the photo');
    return { blob, url: URL.createObjectURL(blob), width, height };
  };

  const session = new ScanSession<WebPhoto>({
    config,
    capture,
    discard: (photo) => URL.revokeObjectURL(photo.url),
    verify: options.verify,
    onComplete: options.onComplete,
    onFailure: options.onFailure,
    onEvent: (event) => {
      if (event.type === 'capture_requested' && decorative) replay(flash, 'fgs-go');
      options.onEvent?.(event);
    },
  });

  const cheered = { steps: 0, done: false };

  /** Swell the ring and send a ripple out of the oval. */
  function cheer(): void {
    if (!decorative) return;
    replay(ring, 'fgs-pop');
    replay(ripple, 'fgs-go');
  }

  /**
   * Draw the ring. During a challenge it also counts the share of the current
   * step the user has done so far, so it fills as the head moves; the short
   * transition then smooths the gaps between frames.
   */
  function updateRing(snapshot: ScanSnapshot, done: boolean): void {
    const following = !done && snapshot.status === 'challenge';
    const value = ringFill({
      done,
      status: snapshot.status,
      progress: snapshot.progress,
      stepCount: snapshot.stepCount,
      finalCapture: session.engine.config.finalCapture,
      actionProgress: following ? session.engine.getLive().actionProgress : 0,
    });
    root.dataset.follow = String(following);
    progress.setAttribute('stroke-dashoffset', String(100 * (1 - value)));
  }

  function render(): void {
    if (destroyed) return;
    const snapshot = session.engine.getSnapshot();
    const { phase, failure } = session.getState();
    const done = phase === 'success';
    const inAction = phase === 'scanning' && (snapshot.status === 'challenge' || snapshot.status === 'capturing');

    root.dataset.phase = phase;
    root.dataset.positive = String(done || (phase === 'scanning' && snapshot.guidance === 'action_passed'));
    const heading =
      phase === 'verifying' ? strings.verifying : done ? strings.guidance.completed : guidanceText(snapshot, strings);
    if (heading !== title.textContent) {
      title.textContent = heading;
      // New guidance fades and lifts into place so it reads as new.
      if (decorative) replay(title, 'fgs-lift');
    }
    subtitle.textContent =
      inAction && snapshot.stepCount > 1
        ? stepCounterText(Math.min(snapshot.completedSteps + 1, snapshot.stepCount), snapshot.stepCount, strings)
        : '';

    // Assistive technology hears finished steps only, not the head-following fill.
    ring.setAttribute('aria-valuenow', String(Math.round((done ? 1 : snapshot.progress) * 100)));
    updateRing(snapshot, done);

    const asking = phase === 'scanning' && snapshot.status === 'challenge' && snapshot.guidance !== 'action_passed';
    const positive = done || (phase === 'scanning' && snapshot.guidance === 'action_passed');
    coach.tone(positive ? 'success' : asking ? 'accent' : 'muted');
    coach.hint(asking ? hintDirection(snapshot.action) : null);
    if (phase !== 'scanning') coach.rest();
    check.hidden = !done;
    ringBox.dataset.breathing = String(phase === 'scanning' && !overlay && !snapshot.faceDetected);

    // One cheer per step passed, and one more for the scan as a whole.
    if (snapshot.completedSteps > cheered.steps || (done && !cheered.done)) cheer();
    cheered.steps = snapshot.completedSteps;
    cheered.done = done;

    const wanted = showSteps && snapshot.stepCount > 1 ? snapshot.stepCount : 0;
    while (steps.children.length > wanted) steps.lastElementChild?.remove();
    while (steps.children.length < wanted) el('span', 'fgs-step', steps);
    Array.from(steps.children).forEach((node, index) => {
      const complete = done || index < snapshot.completedSteps;
      const current = !complete && index === snapshot.completedSteps && inAction;
      (node as HTMLElement).dataset.state = complete ? 'done' : current ? 'current' : 'todo';
    });

    if (phase === 'failed') {
      const reason = failure?.reason;
      panelTitle.textContent = strings.failedTitle;
      panelMessage.textContent =
        reason === 'rejected' || reason === 'verify_error'
          ? strings.verifyFailed
          : reason
            ? strings.failures[reason]
            : strings.guidance.failed;
      primary.textContent = strings.retry;
      primary.hidden = !allowRetry;
      primary.onclick = () => session.restart();
      panel.hidden = false;
    } else if (overlay) {
      panelTitle.textContent = overlay.title;
      panelMessage.textContent = overlay.message;
      primary.textContent = overlay.action ?? '';
      primary.hidden = overlay.action === null;
      primary.onclick = () => void startCamera();
      panel.hidden = false;
    } else {
      panel.hidden = true;
    }
  }

  /** Detector errors are reported once per distinct message, not on every frame. */
  let lastDetectError = '';
  function reportDetectError(error: unknown): void {
    const problem = error instanceof Error ? error : new Error(String(error));
    if (problem.message === lastDetectError) return;
    lastDetectError = problem.message;
    options.onError?.(problem);
  }

  let scheduled = false;
  function tick(): void {
    scheduled = false;
    // Only look at faces while a scan is running: not behind "Try again", not
    // while your backend is verifying, not after success.
    if (destroyed || !detector || !stream || session.getState().phase !== 'scanning') return;
    if (!document.hidden && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime !== lastFrameTime) {
      lastFrameTime = video.currentTime;
      try {
        const faces = detector.detect(video, performance.now());
        measureLight(faces);
        session.feed(faces, video.videoHeight / video.videoWidth);
        // The snapshot only changes when something is decided; these follow every frame.
        coach.follow(session.engine.getLive());
        updateRing(session.engine.getSnapshot(), false);
      } catch (error) {
        reportDetectError(error);
      }
    }
    schedule();
  }

  /** Brightness of the face (or of the middle of the frame while no face is found). */
  function measureLight(faces: readonly FaceObservation[]): void {
    if (!lightCheck) return;
    const now = performance.now();
    if (now - lastLightAt < LIGHT_INTERVAL_MS) return;
    lastLightAt = now;
    const context = lightCanvas.getContext('2d', { willReadFrequently: true });
    if (!context) return;
    const face = faces[0];
    const area = face ? face.bounds : { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    const left = Math.max(0, area.x) * video.videoWidth;
    const top = Math.max(0, area.y) * video.videoHeight;
    const width = Math.min(1 - Math.max(0, area.x), area.width) * video.videoWidth;
    const height = Math.min(1 - Math.max(0, area.y), area.height) * video.videoHeight;
    if (width < 1 || height < 1) return;
    try {
      context.drawImage(video, left, top, width, height, 0, 0, LIGHT_SAMPLE, LIGHT_SAMPLE);
      session.engine.setBrightness(rgbaBrightness(context.getImageData(0, 0, LIGHT_SAMPLE, LIGHT_SAMPLE).data));
    } catch {
      // A cross-origin stream cannot be read back. Carry on without the check.
      lightCheck = false;
      session.engine.setBrightness(null);
    }
  }

  function schedule(): void {
    if (destroyed || scheduled || !detector || !stream) return;
    scheduled = true;
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(tick);
    else requestAnimationFrame(tick);
  }

  /** The camera stopped on its own: unplugged, or taken by another app. */
  function onTrackEnded(): void {
    if (destroyed || !stream) return;
    stopStream();
    overlay = { title: strings.cameraErrorTitle, message: strings.noCamera, action: strings.retry };
    render();
    options.onError?.(new Error('The camera stopped'));
  }

  /** Browsers pause video in a hidden tab, and frame callbacks stop with it. Pick up where we left off. */
  function resume(): void {
    if (destroyed || document.hidden || !stream) return;
    if (video.paused) void video.play().catch(() => undefined);
    schedule();
  }

  function stopStream(): void {
    if (!stream) return;
    for (const track of stream.getVideoTracks()) track.removeEventListener('ended', onTrackEnded);
    if (ownsStream) for (const track of stream.getTracks()) track.stop();
    stream = null;
    ownsStream = false;
    video.srcObject = null;
  }

  async function startCamera(): Promise<void> {
    overlay = { title: strings.loadingCamera, message: '', action: null };
    render();
    try {
      if (!stream) {
        let acquired: MediaStream;
        let owned = false;
        if (options.stream) {
          acquired = options.stream;
        } else {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('Camera access needs a secure (https) page and a browser that supports it.');
          }
          acquired = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, ...options.videoConstraints },
          });
          owned = true;
        }
        if (destroyed) {
          if (owned) for (const track of acquired.getTracks()) track.stop();
          return;
        }
        stream = acquired;
        ownsStream = owned;
        for (const track of acquired.getVideoTracks()) track.addEventListener('ended', onTrackEnded);
      }
      video.srcObject = stream;
      await video.play();
      if (!detector) {
        const source = options.detector;
        const created =
          typeof source === 'function' ? await source() : (source ?? (await createMediaPipeDetector(options.mediapipe)));
        if (destroyed) {
          if (typeof source !== 'object') created.close();
          return;
        }
        detector = created;
      }
      if (destroyed) return;
      overlay = null;
      session.start();
      render();
      schedule();
    } catch (error) {
      if (destroyed) return;
      const problem = cameraProblem(error, strings);
      overlay = { ...problem, action: strings.retry };
      render();
      options.onError?.(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** React to the scan starting, stopping and finishing. */
  function onPhase(): void {
    render();
    const phase = session.getState().phase;
    // Done: let go of the camera so its light goes off. A later restart() asks for it again.
    if (phase === 'success') stopStream();
    else if (phase === 'scanning') schedule();
  }

  const offSnapshot = session.engine.subscribe(render);
  const offState = session.subscribe(onPhase);
  document.addEventListener('visibilitychange', resume);
  video.addEventListener('pause', resume);
  render();
  void startCamera();

  return {
    session,
    restart() {
      if (destroyed) return;
      session.restart();
      if (stream) schedule();
      else void startCamera();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      offSnapshot();
      offState();
      document.removeEventListener('visibilitychange', resume);
      video.removeEventListener('pause', resume);
      session.stop();
      video.pause();
      stopStream();
      // A detector the host passed in is the host's to close.
      if (detector && typeof options.detector !== 'object') detector.close();
      detector = null;
      root.remove();
    },
  };
}
