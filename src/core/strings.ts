import type { FailureReason, Guidance, LivenessAction, ScanSnapshot } from './types';

/** Every piece of text the scanner shows. Override any part to translate or re-word. */
export interface ScannerStrings {
  /** Shown for the action the user is being asked to perform. */
  actions: Record<LivenessAction, string>;
  /** Shown for every other state. `perform_action` and `failed` are replaced by the action / failure text. */
  guidance: Record<Guidance, string>;
  failures: Record<FailureReason, string>;
  /** `{current}` and `{total}` are replaced. */
  stepCounter: string;
  loadingCamera: string;
  noCamera: string;
  permissionTitle: string;
  permissionMessage: string;
  permissionButton: string;
  cameraErrorTitle: string;
  verifying: string;
  verifyFailed: string;
  failedTitle: string;
  retry: string;
  cancel: string;
}

export const defaultStrings: ScannerStrings = {
  actions: {
    blink: 'Blink your eyes',
    smile: 'Smile',
    turn_left: 'Turn your head to the left',
    turn_right: 'Turn your head to the right',
    look_up: 'Raise your head',
    look_down: 'Lower your head',
    nod: 'Nod your head',
  },
  guidance: {
    no_face: 'Place your face in the oval',
    multiple_faces: 'Make sure only your face is in view',
    center_face: 'Move your face into the oval',
    move_closer: 'Move closer to the camera',
    move_back: 'Move away from the camera',
    too_dark: 'It is too dark. Move somewhere brighter',
    too_bright: 'Too much light. Move away from bright light',
    look_straight: 'Look straight at the camera',
    hold_still: 'Hold still',
    perform_action: 'Follow the instruction',
    turn_other_way: 'Turn the other way',
    relax_face: 'Relax your face, then smile',
    hold_pose: 'Hold it there',
    action_passed: 'Good',
    capturing: 'Hold still',
    completed: 'All done',
    failed: 'Something went wrong',
  },
  failures: {
    timeout: 'We could not confirm the actions in time.',
    face_lost: 'We lost sight of your face.',
    capture_failed: 'We could not take your photo.',
    session_expired: 'This check took too long.',
  },
  stepCounter: 'Step {current} of {total}',
  loadingCamera: 'Starting camera',
  noCamera: 'No front camera was found on this device.',
  permissionTitle: 'Camera access needed',
  permissionMessage: 'We use your camera to check that it is really you. Nothing is recorded until you start.',
  permissionButton: 'Allow camera',
  cameraErrorTitle: 'Camera problem',
  verifying: 'Checking',
  verifyFailed: 'We could not verify you. Please try again.',
  failedTitle: 'Check not completed',
  retry: 'Try again',
  cancel: 'Cancel',
};

/** Deep partial of `ScannerStrings`: override a single action or message without restating the rest. */
export type ScannerStringOverrides = {
  [K in keyof ScannerStrings]?: ScannerStrings[K] extends string ? string : Partial<ScannerStrings[K]>;
};

export function resolveStrings(overrides?: ScannerStringOverrides): ScannerStrings {
  if (!overrides) return defaultStrings;
  return {
    ...defaultStrings,
    ...(overrides as Partial<ScannerStrings>),
    actions: { ...defaultStrings.actions, ...overrides.actions },
    guidance: { ...defaultStrings.guidance, ...overrides.guidance },
    failures: { ...defaultStrings.failures, ...overrides.failures },
  };
}

/** The one line to show the user for a snapshot. */
export function guidanceText(snapshot: ScanSnapshot, strings: ScannerStrings = defaultStrings): string {
  if (snapshot.guidance === 'perform_action' && snapshot.action) return strings.actions[snapshot.action];
  if (snapshot.guidance === 'failed' && snapshot.failure) return strings.failures[snapshot.failure];
  return strings.guidance[snapshot.guidance];
}

export function stepCounterText(current: number, total: number, strings: ScannerStrings = defaultStrings): string {
  return strings.stepCounter.replace('{current}', String(current)).replace('{total}', String(total));
}
