import { DEFAULT_PREVIEW_ASPECT } from './geometry';
import { type Rng, pick, shuffle } from './random';
import type {
  LivenessAction,
  LivenessConfig,
  ResolvedConfig,
  ScanMode,
  Thresholds,
  Timing,
} from './types';

export const ALL_ACTIONS: readonly LivenessAction[] = [
  'blink',
  'smile',
  'turn_left',
  'turn_right',
  'look_up',
  'look_down',
  'nod',
];

export const DEFAULT_THRESHOLDS: Thresholds = {
  minFaceWidth: 0.45,
  maxFaceWidth: 0.8,
  centerTolerance: 0.16,
  minBrightness: 0.18,
  maxBrightness: 0.92,
  frontalYaw: 12,
  frontalPitch: 15,
  frontalRoll: 20,
  eyeOpen: 0.6,
  eyeClosed: 0.3,
  smile: 0.7,
  smileNeutral: 0.4,
  turnYaw: 18,
  turnCenterYaw: 10,
  lookPitch: 12,
  lookCenterPitch: 8,
  nodAmplitude: 10,
  nodReturn: 0.5,
  classifyMaxAngle: 20,
  secondaryFaceRatio: 0.5,
  maxFaceJump: 0.3,
};

export const DEFAULT_TIMING: Timing = {
  steadyMs: 600,
  minActionMs: 400,
  stepCooldownMs: 650,
  poseHoldMs: 350,
  finalHoldMs: 400,
  faceLostMs: 1200,
  maxFrameGapMs: 3000,
  actionTimeoutMs: 10000,
  sessionTimeoutMs: 0,
  lightPatienceMs: 6000,
};

interface ModePreset {
  actions: LivenessAction[];
  actionCount: number;
  captureActions: 'none' | 'poses' | 'all';
  substituteOnTimeout: boolean;
}

/**
 * - enroll: every pose is needed for the reference set, so a timed-out action is asked again.
 * - authenticate: one expression. A still image cannot change its expression,
 *   which a single head turn does not guarantee.
 * - liveness: three actions, always mixing an expression with a head movement.
 */
export const MODE_PRESETS: Record<ScanMode, ModePreset> = {
  enroll: {
    actions: ['turn_left', 'turn_right', 'look_up', 'blink', 'smile'],
    actionCount: 5,
    captureActions: 'poses',
    substituteOnTimeout: false,
  },
  authenticate: {
    actions: ['blink', 'smile'],
    actionCount: 1,
    captureActions: 'none',
    substituteOnTimeout: true,
  },
  liveness: {
    actions: ['blink', 'smile', 'turn_left', 'turn_right', 'nod'],
    actionCount: 3,
    captureActions: 'none',
    substituteOnTimeout: true,
  },
};

export type ActionKind = 'expression' | 'pose' | 'motion';

/** Expressions resist a printed photo; poses give the angled captures; both are mixed when possible. */
export function actionKind(action: LivenessAction): ActionKind {
  if (action === 'blink' || action === 'smile') return 'expression';
  if (action === 'nod') return 'motion';
  return 'pose';
}

const isExpression = (action: LivenessAction): boolean => actionKind(action) === 'expression';

/** Overrides without their `undefined` entries, so a missing value can never replace a default. */
function defined<T extends object>(overrides: Partial<T> | undefined): Partial<T> {
  const out: Partial<T> = {};
  if (!overrides) return out;
  for (const key of Object.keys(overrides) as Array<keyof T>) {
    if (overrides[key] !== undefined) out[key] = overrides[key];
  }
  return out;
}

interface Range {
  /** Lowest allowed value. */
  min: number;
  max: number;
  /** The lowest value itself is not allowed. */
  above?: boolean;
}

const FRACTION: Range = { min: 0, max: 1, above: true };
const ANGLE: Range = { min: 0, max: 90, above: true };
const DURATION: Range = { min: 0, max: 3_600_000 };
const POSITIVE_DURATION: Range = { min: 0, max: 3_600_000, above: true };

const THRESHOLD_RULES: Record<keyof Thresholds, Range> = {
  minFaceWidth: { min: 0, max: 2, above: true },
  maxFaceWidth: { min: 0, max: 2, above: true },
  centerTolerance: FRACTION,
  minBrightness: { min: 0, max: 1 },
  maxBrightness: FRACTION,
  frontalYaw: ANGLE,
  frontalPitch: ANGLE,
  frontalRoll: ANGLE,
  eyeOpen: FRACTION,
  eyeClosed: FRACTION,
  smile: FRACTION,
  smileNeutral: FRACTION,
  turnYaw: ANGLE,
  turnCenterYaw: ANGLE,
  lookPitch: ANGLE,
  lookCenterPitch: ANGLE,
  nodAmplitude: ANGLE,
  nodReturn: FRACTION,
  classifyMaxAngle: ANGLE,
  secondaryFaceRatio: FRACTION,
  maxFaceJump: { min: 0, max: 2, above: true },
};

const TIMING_RULES: Record<keyof Timing, Range> = {
  steadyMs: DURATION,
  minActionMs: DURATION,
  stepCooldownMs: DURATION,
  poseHoldMs: DURATION,
  finalHoldMs: DURATION,
  faceLostMs: POSITIVE_DURATION,
  maxFrameGapMs: POSITIVE_DURATION,
  actionTimeoutMs: POSITIVE_DURATION,
  sessionTimeoutMs: DURATION,
  lightPatienceMs: DURATION,
};

/**
 * Every number is checked. A threshold that is missing, NaN or out of range
 * would otherwise switch a check off without anyone noticing.
 */
function check<T extends object>(group: string, values: T, rules: Record<keyof T, Range>): void {
  for (const key of Object.keys(rules) as Array<keyof T>) {
    const value = values[key];
    const rule = rules[key];
    const ok =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      (rule.above ? value > rule.min : value >= rule.min) &&
      value <= rule.max;
    if (!ok) {
      const bounds = `${rule.above ? 'more than' : 'at least'} ${rule.min} and at most ${rule.max}`;
      throw new RangeError(`facescanner: ${group}.${String(key)} must be a number, ${bounds}; got ${String(value)}`);
    }
  }
}

function wholeNumber(name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new RangeError(`facescanner: ${name} must be a whole number of 0 or more, got ${String(value)}`);
  }
  return value;
}

function ordered(group: string, low: string, lowValue: number, high: string, highValue: number): void {
  if (lowValue >= highValue) {
    throw new RangeError(`facescanner: ${group}.${low} must be smaller than ${group}.${high}`);
  }
}

/** `sequence` is shorthand for a fixed list: turn it into `actions` with `randomize: false`. */
function withSequence(config: LivenessConfig): LivenessConfig {
  const sequence = config.sequence;
  if (sequence === undefined) return config;
  if (!Array.isArray(sequence)) throw new RangeError('facescanner: sequence must be an array');
  if (sequence.length === 0) {
    throw new RangeError('facescanner: sequence is empty. For a scan with no actions, set actionCount: 0 instead');
  }
  if (config.actions !== undefined) throw new RangeError('facescanner: sequence cannot be combined with actions');
  if (config.actionCount !== undefined) throw new RangeError('facescanner: sequence cannot be combined with actionCount');
  if (config.randomize === true) throw new RangeError('facescanner: sequence cannot be combined with randomize: true');
  if (config.substituteOnTimeout) {
    throw new RangeError('facescanner: sequence cannot be combined with substituteOnTimeout');
  }
  return { ...config, actions: sequence, randomize: false };
}

export function resolveConfig(input: LivenessConfig = {}): ResolvedConfig {
  const config = withSequence(input);
  const mode: ScanMode = config.mode ?? 'liveness';
  const preset = MODE_PRESETS[mode];
  if (!preset) throw new RangeError(`facescanner: unknown mode "${String(mode)}"`);

  const randomize = config.randomize ?? true;
  const requested = config.actions ?? preset.actions;
  if (!Array.isArray(requested)) throw new RangeError('facescanner: actions must be an array');
  if (config.actions && requested.length === 0) {
    // An empty list is almost always a mistake (for example a server that sent nothing).
    throw new RangeError('facescanner: actions is empty. For a scan with no actions, set actionCount: 0 instead');
  }
  for (const action of requested) {
    if (!ALL_ACTIONS.includes(action)) {
      throw new RangeError(`facescanner: unknown action "${String(action)}"`);
    }
  }
  // A random pool is a set; a fixed sequence is taken exactly as given.
  const actions = randomize ? Array.from(new Set(requested)) : requested.slice();

  const fallbackCount = config.actions ? actions.length : Math.min(preset.actionCount, actions.length);
  const actionCount = wholeNumber('actionCount', config.actionCount ?? fallbackCount);
  if (actionCount > actions.length) {
    throw new RangeError(
      `facescanner: actionCount is ${actionCount} but only ${actions.length} different action(s) are available`,
    );
  }

  // A fixed sequence (usually one your server issued) is never changed on the device.
  if (!randomize && config.substituteOnTimeout) {
    throw new RangeError('facescanner: substituteOnTimeout cannot be used with randomize: false');
  }
  const substituteOnTimeout = randomize ? (config.substituteOnTimeout ?? preset.substituteOnTimeout) : false;

  const thresholds: Thresholds = { ...DEFAULT_THRESHOLDS, ...defined(config.thresholds) };
  const timing: Timing = { ...DEFAULT_TIMING, ...defined(config.timing) };
  check('thresholds', thresholds, THRESHOLD_RULES);
  check('timing', timing, TIMING_RULES);
  ordered('thresholds', 'minFaceWidth', thresholds.minFaceWidth, 'maxFaceWidth', thresholds.maxFaceWidth);
  ordered('thresholds', 'minBrightness', thresholds.minBrightness, 'maxBrightness', thresholds.maxBrightness);
  ordered('thresholds', 'eyeClosed', thresholds.eyeClosed, 'eyeOpen', thresholds.eyeOpen);
  ordered('thresholds', 'smileNeutral', thresholds.smileNeutral, 'smile', thresholds.smile);
  ordered('thresholds', 'turnCenterYaw', thresholds.turnCenterYaw, 'turnYaw', thresholds.turnYaw);
  ordered('thresholds', 'lookCenterPitch', thresholds.lookCenterPitch, 'lookPitch', thresholds.lookPitch);

  const previewAspect = config.previewAspect ?? DEFAULT_PREVIEW_ASPECT;
  if (typeof previewAspect !== 'number' || !Number.isFinite(previewAspect) || previewAspect <= 0) {
    throw new RangeError(`facescanner: previewAspect must be a positive number, got ${String(previewAspect)}`);
  }

  const captureActions = config.captureActions ?? preset.captureActions;
  if (captureActions !== 'none' && captureActions !== 'poses' && captureActions !== 'all') {
    throw new RangeError(`facescanner: unknown captureActions "${String(captureActions)}"`);
  }

  return {
    mode,
    actions,
    actionCount,
    randomize,
    seed: config.seed,
    sessionId: config.sessionId,
    captureActions,
    finalCapture: config.finalCapture ?? true,
    previewAspect,
    substituteOnTimeout,
    maxTimeouts: wholeNumber('maxTimeouts', config.maxTimeouts ?? 2),
    maxRestarts: wholeNumber('maxRestarts', config.maxRestarts ?? 3),
    thresholds,
    timing,
  };
}

/** The sequence of actions for one session. */
export function buildSteps(config: ResolvedConfig, rng: Rng): LivenessAction[] {
  if (!config.randomize) return config.actions.slice(0, config.actionCount);

  const order = shuffle(config.actions, rng);
  const steps = order.slice(0, config.actionCount);
  const spare = order.slice(config.actionCount);

  // With two or more actions, ask for at least one expression and one head
  // movement when the pool allows it: a single prepared trick should not be
  // enough to get through.
  if (steps.length >= 2) {
    for (const wantExpression of [true, false]) {
      const matches = (action: LivenessAction) => isExpression(action) === wantExpression;
      if (steps.some(matches)) continue;
      const replacementIndex = spare.findIndex(matches);
      if (replacementIndex < 0) continue;
      const replacement = spare[replacementIndex] as LivenessAction;
      const swapOut = steps.length - 1;
      spare[replacementIndex] = steps[swapOut] as LivenessAction;
      steps[swapOut] = replacement;
    }
    return shuffle(steps, rng);
  }
  return steps;
}

/**
 * Another action to ask for after `current` timed out, or undefined to ask for
 * the same one again.
 *
 * The replacement is always the same kind: an expression for an expression, a
 * head movement for a head movement, and never one already in the sequence.
 * Someone whose smile is not picked up is offered a blink. What must not
 * happen is an expression being traded for a head turn: expressions are what a
 * still image cannot do, so waiting one out must not make the check easier.
 */
export function pickSubstitute(
  config: ResolvedConfig,
  steps: readonly LivenessAction[],
  current: LivenessAction,
  rng: Rng,
): LivenessAction | undefined {
  const candidates = config.actions.filter(
    (action) => action !== current && !steps.includes(action) && isExpression(action) === isExpression(current),
  );
  return pick(candidates, rng);
}
