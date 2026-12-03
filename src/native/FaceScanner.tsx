import {
  Component,
  type ErrorInfo,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  Linking,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
  useColorScheme,
  useWindowDimensions,
} from 'react-native';
import {
  Camera,
  type CameraDevice,
  type CameraRef,
  type CameraViewProps,
  CommonResolutions,
  type PermissionStatus,
  VisionCamera,
  addOnCameraDevicesChangedListener,
  getDefaultCameraDevice,
  usePhotoOutput,
} from 'react-native-vision-camera';
import { type Face, createFaceDetectorOutput } from 'react-native-vision-camera-face-detector';
import {
  type ScannerStringOverrides,
  guidanceText,
  resolveStrings,
  stepCounterText,
} from '../core/strings';
import type {
  FaceObservation,
  LivenessConfig,
  ScanEvent,
  ScanFailure,
  ScanResult,
} from '../core/types';
import { exposureBrightness, pixelBrightness } from '../core/light';
import { useScanSession } from '../react/useScanSession';
import { ProgressRing } from './ProgressRing';
import {
  Appear,
  CheckBadge,
  DirectionHint,
  FaceCoach,
  Flash,
  Pop,
  Ripple,
  hintDirection,
  useCoach,
  useReducedMotion,
} from './motion';
import { defaultYawSign, detectionOptions, fromMLKitFace, viewProjection } from './mlkit';
import { type FaceScannerTheme, resolveTheme } from './theme';

/** A photo written to the device's temporary directory. */
export interface NativePhoto {
  /** Absolute file path. */
  path: string;
  /** The same file as a `file://` URI, ready for `<Image>` or an upload. */
  uri: string;
  /** Size of the upright picture in pixels, as an image viewer shows it. */
  width: number;
  height: number;
  /** True when the picture is flipped left to right, the way the preview shows it. */
  isMirrored: boolean;
  /**
   * How the pixels are stored in the file: 'up' when they are already upright,
   * 'left', 'right' or 'down' when the file relies on its EXIF orientation tag,
   * as camera photos usually do. Image views and most image libraries apply the
   * tag for you.
   */
  orientation: string;
}

export type FaceScanResult = ScanResult<NativePhoto>;

export interface FaceScannerProps extends LivenessConfig {
  /** The scan (and `verify`, when given) succeeded. */
  onComplete: (result: FaceScanResult) => void;
  /** The attempt ended without success. The built-in screen offers "Try again" unless `allowRetry` is false. */
  onFailure?: (failure: ScanFailure) => void;
  /** Shows a close button and a cancel action when provided. */
  onCancel?: () => void;
  /** Every engine event, for analytics, haptics or screen brightness. */
  onEvent?: (event: ScanEvent) => void;
  /** Camera or rendering errors. */
  onError?: (error: Error) => void;
  /**
   * Accept or reject the finished scan, typically by sending it to your
   * backend. The scanner shows a "checking" state while it runs.
   */
  verify?: (result: FaceScanResult) => boolean | Promise<boolean>;
  /** Set false while the screen is not focused to release the camera. Default true. */
  active?: boolean;
  theme?: Partial<FaceScannerTheme>;
  /** Default 'auto' follows the system setting. */
  colorScheme?: 'light' | 'dark' | 'auto';
  strings?: ScannerStringOverrides;
  /** Width of the oval in points. Its height follows `previewAspect` (1.3 by default). Default fits the screen. */
  previewSize?: number;
  /**
   * Measure how much light there is and ask the user to find better light when
   * it is too dark or washed out. Default true. The level comes from the
   * camera's own exposure read-out where the camera reports it, and otherwise
   * from a tiny copy of the preview.
   */
  lightCheck?: boolean;
  /** Show the row of step markers. Default true. */
  showSteps?: boolean;
  /**
   * Show the coach: a small face under the oval that mirrors the user's head,
   * blinks and smiles with them, and points the way for each action. Default true.
   */
  showCoach?: boolean;
  /**
   * Decorative movement: the ring swelling when a step passes, ripples, the
   * shutter flash, text sliding in. Default true. It is also left out when the
   * user has asked the system to reduce motion. The ring still shows progress.
   */
  animations?: boolean;
  /** Offer "Try again" on the failure screen. Default true. */
  allowRetry?: boolean;
  /** Swap left and right. Use when "turn left" completes on a right turn on your device. */
  invertYaw?: boolean;
  /** 'accurate' (default) or 'fast' ML Kit detection. */
  performanceMode?: 'fast' | 'accurate';
  /** Play the system shutter sound when a photo is taken. Default false. */
  shutterSound?: boolean;
  /** Size the photos aim for, in pixels. Default 1440 x 1920, plenty for face matching and quick to upload. */
  photoResolution?: { width: number; height: number };
  /** JPEG quality of the photos, 0 to 1. Default 0.9. */
  photoQuality?: number;
  /**
   * Extra props for the underlying VisionCamera `<Camera>`, e.g. `constraints`.
   * The ones the scanner sets itself are ignored: `device`, `outputs`,
   * `mirrorMode`, `resizeMode`, `isActive`, `ref`, `style` and `onError` (use the
   * scanner's own `onError`). Only ask for features the front camera has: a
   * feature it lacks is reported as a camera error.
   */
  cameraProps?: Partial<CameraViewProps>;
  /**
   * Called with photos that were taken but will not be in the result (the run
   * they belonged to was thrown away). They are files in the temporary
   * directory; delete them here if you do not want to wait for the system to.
   */
  onDiscardPhoto?: (photo: NativePhoto) => void;
  style?: StyleProp<ViewStyle>;
}

const RING_GAP = 8;
const RING_THICKNESS = 5;
const COACH_SIZE = 40;
/** Screens shorter than this have no room for the coach. */
const COACH_MIN_HEIGHT = 620;
/** How often the light level is read from the camera. */
const LIGHT_INTERVAL_MS = 700;
/** Exposure readings the camera may fail to give in a row before it is no longer asked. */
const LIGHT_MISSES_ALLOWED = 4;
/** How often the preview is sampled when that is how light is measured. Slower: it copies pixels. */
const SNAPSHOT_INTERVAL_MS = 1200;
/** Snapshots that may fail in a row before no more are taken. */
const SNAPSHOT_MISSES_ALLOWED = 2;
/** The snapshot is shrunk to at most this many pixels on its longer side before it is read. */
const SNAPSHOT_SIZE = 32;

/**
 * How the light level is measured. Cameras that report their exposure are
 * simply asked. For the ones that do not (many Android front cameras) a tiny
 * copy of the preview is read instead. Each way is dropped once it has failed
 * a few times in a row; with both gone the scan runs without the check.
 */
interface LightMeter {
  /** When the camera was last asked, and when the preview was last copied. */
  at: number;
  snapshotAt: number;
  exposureMisses: number;
  snapshotMisses: number;
  exposureOff: boolean;
  snapshotOff: boolean;
  /** A snapshot is being read. */
  busy: boolean;
  aperture: number;
}
const newLightMeter = (aperture = 2): LightMeter => ({
  at: 0,
  snapshotAt: 0,
  exposureMisses: 0,
  snapshotMisses: 0,
  exposureOff: false,
  snapshotOff: false,
  busy: false,
  aperture,
});

/** Mean brightness (0..1) of what the preview is showing, or null when it cannot be read. */
async function snapshotBrightness(camera: CameraRef): Promise<number | null> {
  const snapshot = await camera.takeSnapshot();
  let small: typeof snapshot | undefined;
  try {
    const { width, height } = snapshot;
    if (!(width > 0) || !(height > 0)) return null;
    const scale = SNAPSHOT_SIZE / Math.max(width, height);
    if (scale < 1) {
      small = await snapshot.resizeAsync(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    }
    const pixels = await (small ?? snapshot).toRawPixelDataAsync();
    return pixelBrightness(new Uint8Array(pixels.buffer), pixels.pixelFormat);
  } finally {
    // These hold native memory; do not leave them to the garbage collector.
    try {
      small?.dispose();
    } catch {
      // Already released.
    }
    try {
      snapshot.dispose();
    } catch {
      // Already released.
    }
  }
}
const DEFAULT_PHOTO_RESOLUTION = CommonResolutions.FHD_4_3;
/** A system prompt that resolves faster than this was never shown: access is blocked in settings. */
const INSTANT_DENIAL_MS = 350;

function toFileUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

function even(value: number): number {
  return Math.round(value / 2) * 2;
}

/** The engine configuration, picked out of the component props. */
function pickConfig(props: FaceScannerProps): LivenessConfig {
  const config: LivenessConfig = {};
  if (props.mode !== undefined) config.mode = props.mode;
  if (props.sequence !== undefined) config.sequence = props.sequence;
  if (props.actions !== undefined) config.actions = props.actions;
  if (props.actionCount !== undefined) config.actionCount = props.actionCount;
  if (props.randomize !== undefined) config.randomize = props.randomize;
  if (props.seed !== undefined) config.seed = props.seed;
  if (props.sessionId !== undefined) config.sessionId = props.sessionId;
  if (props.captureActions !== undefined) config.captureActions = props.captureActions;
  if (props.finalCapture !== undefined) config.finalCapture = props.finalCapture;
  if (props.previewAspect !== undefined) config.previewAspect = props.previewAspect;
  if (props.substituteOnTimeout !== undefined) config.substituteOnTimeout = props.substituteOnTimeout;
  if (props.maxTimeouts !== undefined) config.maxTimeouts = props.maxTimeouts;
  if (props.maxRestarts !== undefined) config.maxRestarts = props.maxRestarts;
  if (props.thresholds !== undefined) config.thresholds = props.thresholds;
  if (props.timing !== undefined) config.timing = props.timing;
  return config;
}

/** Camera permission that re-checks when the user comes back from the settings app. */
function useCameraAccess(): { status: PermissionStatus; asking: boolean; request: () => Promise<void> } {
  const [status, setStatus] = useState<PermissionStatus>(() => VisionCamera.cameraPermissionStatus);
  // True while the system is being asked. The scanner asks as soon as it opens,
  // so this starts true whenever there is something to ask for.
  const [asking, setAsking] = useState(status !== 'authorized' && status !== 'restricted');
  const askedOnMount = useRef(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  /** Called from the "Allow camera" button. */
  const request = useCallback(async () => {
    const startedAt = Date.now();
    setAsking(true);
    try {
      await VisionCamera.requestCameraPermission();
    } catch {
      // The status read below says what happened.
    }
    if (!mounted.current) return;
    const answer = VisionCamera.cameraPermissionStatus;
    setStatus(answer);
    setAsking(false);
    // The system prompt never appeared, so access can only be changed in settings.
    if (answer !== 'authorized' && Date.now() - startedAt < INSTANT_DENIAL_MS) {
      await Linking.openSettings();
    }
  }, []);

  // Ask once when the scanner opens. Settings are only ever opened from a tap.
  useEffect(() => {
    if (askedOnMount.current) return;
    askedOnMount.current = true;
    if (status === 'authorized' || status === 'restricted') return;
    const settle = () => {
      if (!mounted.current) return;
      setStatus(VisionCamera.cameraPermissionStatus);
      setAsking(false);
    };
    VisionCamera.requestCameraPermission().then(settle, settle);
  }, [status]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') setStatus(VisionCamera.cameraPermissionStatus);
    });
    return () => subscription.remove();
  }, []);

  return { status, asking, request };
}

/**
 * The front camera, once the system has listed its cameras. `searching` stays
 * true until that list has arrived, so "still starting" is never mistaken for
 * "this device has no front camera".
 */
function useFrontCamera(): { device: CameraDevice | undefined; searching: boolean } {
  const [found, setFound] = useState<{ device: CameraDevice | undefined; searching: boolean }>({
    device: undefined,
    searching: true,
  });
  useEffect(() => {
    let alive = true;
    const settle = (device: CameraDevice | undefined) => {
      if (!alive) return;
      // Keep the same object while it is the same camera: a new one would restart the camera.
      setFound((previous) =>
        !previous.searching && previous.device?.id === device?.id ? previous : { device, searching: false },
      );
    };
    const look = () => {
      getDefaultCameraDevice('front').then(settle, () => settle(undefined));
    };
    look();
    const subscription = addOnCameraDevicesChangedListener(look);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return found;
}

function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => setActive(next === 'active'));
    return () => subscription.remove();
  }, []);
  return active;
}

function ScannerBody(props: FaceScannerProps) {
  const {
    onComplete,
    onFailure,
    onCancel,
    onEvent,
    onError,
    verify,
    active = true,
    showSteps = true,
    allowRetry = true,
    performanceMode = 'accurate',
    lightCheck = true,
    showCoach = true,
  } = props;

  const window = useWindowDimensions();
  const systemScheme = useColorScheme();
  const theme = useMemo(
    () => resolveTheme(props.theme, props.colorScheme ?? 'auto', systemScheme),
    [props.theme, props.colorScheme, systemScheme],
  );
  const strings = useMemo(() => resolveStrings(props.strings), [props.strings]);

  const access = useCameraAccess();
  const appActive = useAppActive();
  const { device, searching } = useFrontCamera();
  const cameraRef = useRef<CameraRef>(null);
  const [cameraKey, setCameraKey] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const photoOutput = usePhotoOutput({
    targetResolution: props.photoResolution ?? DEFAULT_PHOTO_RESOLUTION,
    // JPEG everywhere: the system default on iPhone is HEIC, which many backends cannot read.
    containerFormat: 'jpeg',
    quality: props.photoQuality ?? 0.9,
    qualityPrioritization: 'speed',
  });
  const shutterSound = props.shutterSound ?? false;
  const capture = useCallback(async (): Promise<NativePhoto> => {
    const photo = await photoOutput.capturePhotoToFile({ flashMode: 'off', enableShutterSound: shutterSound }, {});
    // Cameras store the picture the way the sensor sits (usually on its side) and note how to turn it.
    const sideways = photo.orientation === 'left' || photo.orientation === 'right';
    return {
      path: photo.filePath,
      uri: toFileUri(photo.filePath),
      width: sideways ? photo.height : photo.width,
      height: sideways ? photo.width : photo.height,
      isMirrored: photo.isMirrored,
      orientation: photo.orientation,
    };
  }, [photoOutput, shutterSound]);

  // Motion. The ring is driven directly so that it can follow the head between renders.
  const reducedMotion = useReducedMotion();
  const still = props.animations === false || reducedMotion;
  const coach = useCoach();
  const ring = useRef(new Animated.Value(0)).current;
  const ringAt = useRef(0);
  const driveRing = useCallback(
    (target: number, quick: boolean) => {
      const value = Math.min(1, Math.max(0, Number.isFinite(target) ? target : 0));
      if (Math.abs(value - ringAt.current) < 0.002) return;
      ringAt.current = value;
      Animated.timing(ring, {
        toValue: value,
        duration: quick ? 160 : 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    },
    [ring],
  );
  const [shots, setShots] = useState(0);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const handleEvent = useCallback((event: ScanEvent) => {
    if (event.type === 'capture_requested') setShots((count) => count + 1);
    onEventRef.current?.(event);
  }, []);

  const granted = access.status === 'authorized';
  const session = useScanSession<NativePhoto>({
    config: pickConfig(props),
    capture,
    discard: props.onDiscardPhoto,
    verify,
    onComplete,
    onFailure,
    onEvent: handleEvent,
    paused: !active || !appActive || !granted || cameraError !== null,
  });
  const { snapshot, phase, feed, engine } = session;
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const lightCheckRef = useRef(lightCheck);
  lightCheckRef.current = lightCheck;
  useEffect(() => {
    if (!lightCheck) engine.setBrightness(null);
  }, [engine, lightCheck]);

  const yawSign = (props.invertYaw ? -1 : 1) * defaultYawSign(Platform.OS);
  const yawSignRef = useRef(yawSign);
  yawSignRef.current = yawSign;
  /** Size of the camera preview on screen, in points. Set further down, once the layout is known. */
  const previewRef = useRef({ width: 0, height: 0, aspect: 1 });
  const lightRef = useRef<LightMeter>(newLightMeter());
  useEffect(() => {
    // A different camera: read its lens once and give the light check a fresh start.
    let aperture = 2;
    try {
      const reported = device?.lensAperture;
      if (typeof reported === 'number' && reported > 0) aperture = reported;
    } catch {
      // Keep the usual phone aperture.
    }
    lightRef.current = newLightMeter(aperture);
  }, [device, cameraKey]);

  const handleFaces = useCallback(
    (faces: Face[]) => {
      const camera = cameraRef.current;
      if (!camera) return;

      // Light level, a couple of times a second.
      const light = lightRef.current;
      if (lightCheckRef.current && !(light.exposureOff && light.snapshotOff)) {
        const now = Date.now();
        if (now - light.at >= LIGHT_INTERVAL_MS) {
          light.at = now;
          const meter = engineRef.current;

          // First choice: the exposure the camera settled on.
          let level: number | null = null;
          if (!light.exposureOff) {
            try {
              const controller = camera.controller;
              if (controller) level = exposureBrightness(controller.iso, controller.exposureDuration, light.aperture);
            } catch {
              level = null;
            }
            if (level !== null) {
              light.exposureMisses = 0;
              meter.setBrightness(level);
            } else {
              light.exposureMisses += 1;
              if (light.exposureMisses > LIGHT_MISSES_ALLOWED) light.exposureOff = true;
            }
          }

          // Otherwise: a tiny copy of what the preview shows. Started on the very
          // first miss, so there is a reading before the flow gets going.
          if (level === null && !light.snapshotOff && !light.busy && now - light.snapshotAt >= SNAPSHOT_INTERVAL_MS) {
            light.snapshotAt = now;
            light.busy = true;
            const settle = (seen: number | null) => {
              light.busy = false;
              // A different camera has its own meter by now, and the check may have been switched off meanwhile.
              if (lightRef.current !== light || !lightCheckRef.current) return;
              if (seen !== null) {
                light.snapshotMisses = 0;
                engineRef.current.setBrightness(seen);
                return;
              }
              light.snapshotMisses += 1;
              if (light.snapshotMisses > SNAPSHOT_MISSES_ALLOWED) {
                light.snapshotOff = true;
                // Neither way works here. Carry on without the check.
                if (light.exposureOff) engineRef.current.setBrightness(null);
              }
            };
            snapshotBrightness(camera).then(settle, () => settle(null));
          }
          if (light.exposureOff && light.snapshotOff) meter.setBrightness(null);
        }
      }

      const preview = previewRef.current;
      const observations: FaceObservation[] = [];
      try {
        const project = viewProjection(
          (point) => camera.convertCameraPointToViewPoint(point),
          preview.width,
          preview.height,
        );
        for (const face of faces) {
          const observation = fromMLKitFace(face, { yawSign: yawSignRef.current === 1 ? 1 : -1, project });
          if (observation) observations.push(observation);
        }
      } catch {
        // The preview is not on screen yet, so positions cannot be mapped. Wait for the next frame.
        return;
      }
      // Positions are now fractions of the preview itself, so the preview is the frame.
      feed(observations, preview.aspect);

      // Let the screen react to this frame without waiting for a render: the
      // coach copies the head, and the ring fills as the action is carried out.
      const current = engineRef.current;
      const live = current.getLive();
      coach.follow(live);
      const now = current.getSnapshot();
      if (now.status === 'challenge') {
        const parts = now.stepCount + (current.config.finalCapture ? 1 : 0);
        if (parts > 0) driveRing(now.progress + live.actionProgress / parts, true);
      } else if (now.status !== 'completed') {
        // Not in an action: show what is finished. This also takes the ring back
        // after a restart part-way through the first action, when "finished" is 0 before and after.
        driveRing(now.progress, false);
      }
    },
    [coach, driveRing, feed],
  );
  const handleFacesRef = useRef(handleFaces);
  handleFacesRef.current = handleFaces;

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const detectorErrorReported = useRef(false);

  // Detection runs natively as one of the camera's outputs and only hands the
  // faces to JavaScript. Creating it again would restart the camera, so it is
  // made once per `performanceMode` and reaches the latest handlers through refs.
  const faceOutput = useMemo(
    () =>
      createFaceDetectorOutput({
        ...detectionOptions(performanceMode),
        onFacesDetected: (faces) => handleFacesRef.current(faces),
        onError: (error) => {
          // One frame failing to analyse is not worth interrupting the user for; report it once.
          if (detectorErrorReported.current) return;
          detectorErrorReported.current = true;
          onErrorRef.current?.(error instanceof Error ? error : new Error(String(error)));
        },
      }),
    [performanceMode],
  );
  const outputs = useMemo(() => [photoOutput, faceOutput], [photoOutput, faceOutput]);

  const handleCameraError = useCallback(
    (error: { message?: string }) => {
      const message = error?.message ?? 'The camera stopped unexpectedly';
      setCameraError(message);
      onError?.(error instanceof Error ? error : new Error(message));
    },
    [onError],
  );

  const retryCamera = useCallback(() => {
    setCameraError(null);
    detectorErrorReported.current = false;
    setCameraKey((key) => key + 1);
  }, []);

  // Text shown to the user, also spoken for screen reader users.
  const done = phase === 'success';
  const failed = phase === 'failed';
  const title =
    phase === 'verifying'
      ? strings.verifying
      : done
        ? strings.guidance.completed
        : guidanceText(snapshot, strings);
  const inAction = phase === 'scanning' && (snapshot.status === 'challenge' || snapshot.status === 'capturing');
  const subtitle =
    inAction && snapshot.stepCount > 1
      ? stepCounterText(Math.min(snapshot.completedSteps + 1, snapshot.stepCount), snapshot.stepCount, strings)
      : '';
  useEffect(() => {
    if (title) AccessibilityInfo.announceForAccessibility(title);
  }, [title]);

  // Steps completed, restarts and the finish move the ring from here; in between it follows the head.
  useEffect(() => {
    if (done) driveRing(1, false);
    else if (snapshot.status !== 'challenge') driveRing(snapshot.progress, false);
  }, [done, driveRing, snapshot.progress, snapshot.status]);

  // Counts the moments worth celebrating: each step passed, and the finish.
  const cheers = useRef({ count: 0, steps: 0, done: false });
  if (snapshot.completedSteps > cheers.current.steps || (done && !cheers.current.done)) cheers.current.count += 1;
  cheers.current.steps = snapshot.completedSteps;
  cheers.current.done = done;
  const cheer = cheers.current.count;

  // A head-shaped oval: `ovalWidth` wide and `aspect` times as tall.
  const aspect = engine.config.previewAspect;
  const ovalWidth = even(
    props.previewSize ?? Math.max(150, Math.min(window.width * 0.62, (window.height * 0.4) / aspect, 280)),
  );
  const ovalHeight = Math.round(ovalWidth * aspect);
  previewRef.current = { width: ovalWidth, height: ovalHeight, aspect };
  const ringWidth = ovalWidth + 2 * (RING_GAP + RING_THICKNESS);
  const ringHeight = ringWidth * aspect;
  // The camera is a plain rectangle (Android draws it on a surface that ignores
  // rounded clipping). A thick ring in the background colour, stretched into an
  // oval, covers everything outside the oval: its hole is the visible face area.
  const maskBorder = Math.ceil(ovalWidth * 0.22) + 1;
  const maskSize = ovalWidth - 2 + 2 * maskBorder;
  const stagePadding = Math.ceil(maskBorder * aspect - (ringHeight - ovalHeight) / 2);

  // The mask has to be the colour actually behind it, which a `style` background overrides.
  const flatStyle = StyleSheet.flatten(props.style) as ViewStyle | undefined;
  const backdrop = typeof flatStyle?.backgroundColor === 'string' ? flatStyle.backgroundColor : theme.background;
  const {
    device: _device,
    outputs: _outputs,
    mirrorMode: _mirrorMode,
    resizeMode: _resizeMode,
    isActive: _isActive,
    ref: _ref,
    onError: _onError,
    style: _style,
    ...extraCameraProps
  } = props.cameraProps ?? {};

  const ringColor = failed ? theme.danger : done ? theme.success : theme.accent;
  const positive = done || (phase === 'scanning' && snapshot.guidance === 'action_passed');
  const titleFont = theme.titleFontFamily ?? theme.fontFamily;
  const bodyFont = theme.fontFamily;

  const direction =
    inAction && snapshot.guidance !== 'action_passed' && snapshot.status === 'challenge'
      ? hintDirection(snapshot.action)
      : null;
  const coachShown = showCoach && window.height >= COACH_MIN_HEIGHT;
  const coachColor = positive ? theme.success : inAction ? theme.accent : theme.mutedText;

  const showCamera = granted && device != null && cameraError === null;
  const cameraActive = showCamera && active && appActive && phase === 'scanning';

  let panel: ReactNode = null;
  if (access.status !== 'authorized') {
    // Android reports "not determined" again after one refusal (it may still be
    // asked a second time), so the status alone cannot mean "still asking".
    panel =
      access.asking ? (
        <Panel theme={theme} busy title={strings.loadingCamera} />
      ) : (
        <Panel
          theme={theme}
          title={strings.permissionTitle}
          message={strings.permissionMessage}
          primary={access.status === 'restricted' ? undefined : strings.permissionButton}
          onPrimary={access.request}
          secondary={onCancel ? strings.cancel : undefined}
          onSecondary={onCancel}
        />
      );
  } else if (searching) {
    panel = <Panel theme={theme} busy title={strings.loadingCamera} />;
  } else if (device == null) {
    panel = (
      <Panel
        theme={theme}
        title={strings.noCamera}
        secondary={onCancel ? strings.cancel : undefined}
        onSecondary={onCancel}
      />
    );
  } else if (cameraError !== null) {
    panel = (
      <Panel
        theme={theme}
        title={strings.cameraErrorTitle}
        message={cameraError}
        primary={strings.retry}
        onPrimary={retryCamera}
        secondary={onCancel ? strings.cancel : undefined}
        onSecondary={onCancel}
      />
    );
  } else if (failed) {
    const reason = session.failure?.reason;
    const message =
      reason === 'rejected' || reason === 'verify_error'
        ? strings.verifyFailed
        : reason
          ? strings.failures[reason]
          : strings.guidance.failed;
    panel = (
      <Panel
        theme={theme}
        title={strings.failedTitle}
        message={message}
        primary={allowRetry ? strings.retry : undefined}
        onPrimary={session.restart}
        secondary={onCancel ? strings.cancel : undefined}
        onSecondary={onCancel}
      />
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: theme.background }, props.style]}>
      <View style={[styles.stage, { paddingVertical: stagePadding }]}>
        <View style={{ width: ringWidth, height: ringHeight, alignItems: 'center', justifyContent: 'center' }}>
          <View style={[styles.preview, { width: ovalWidth, height: ovalHeight }]}>
            {showCamera ? (
              <Camera
                {...extraCameraProps}
                key={cameraKey}
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                device={device}
                isActive={cameraActive}
                outputs={outputs}
                // A selfie preview is a mirror, and the oval shows the middle of the picture.
                mirrorMode="auto"
                resizeMode="cover"
                onError={handleCameraError}
              />
            ) : null}
            {still ? null : <Flash trigger={shots} />}
          </View>
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: (ringWidth - maskSize) / 2,
              top: (ringHeight - maskSize) / 2,
              width: maskSize,
              height: maskSize,
              borderRadius: maskSize / 2,
              borderWidth: maskBorder,
              borderColor: backdrop,
              transform: [{ scaleY: aspect }],
            }}
          />
          <Pop trigger={cheer} breathing={phase === 'scanning' && !snapshot.faceDetected && panel === null} still={still}>
            <ProgressRing
              size={ringWidth}
              aspect={aspect}
              thickness={RING_THICKNESS}
              progress={done ? 1 : snapshot.progress}
              animated={ring}
              color={ringColor}
              trackColor={theme.track}
            />
          </Pop>
          {still ? null : (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.centered]}>
              <Ripple width={ringWidth} aspect={aspect} color={theme.success} trigger={cheer} />
            </View>
          )}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.centered]}>
            <CheckBadge
              shown={done}
              size={Math.round(ovalWidth * 0.4)}
              color={theme.success}
              onColor={theme.background}
              still={still}
            />
          </View>
        </View>
      </View>

      {coachShown ? (
        <View style={[styles.coach, { marginTop: -Math.max(0, stagePadding - 14) }]} accessible={false}>
          <View style={styles.coachSide}>
            {direction === 'left' ? <DirectionHint direction="left" color={theme.accent} still={still} /> : null}
          </View>
          <View style={styles.centered}>
            <View style={styles.coachAbove}>
              {direction === 'up' ? <DirectionHint direction="up" color={theme.accent} still={still} /> : null}
            </View>
            <FaceCoach size={COACH_SIZE} color={coachColor} values={coach.values} />
            <View style={styles.coachBelow}>
              {direction === 'down' ? <DirectionHint direction="down" color={theme.accent} still={still} /> : null}
            </View>
          </View>
          <View style={styles.coachSide}>
            {direction === 'right' ? <DirectionHint direction="right" color={theme.accent} still={still} /> : null}
          </View>
        </View>
      ) : null}

      <View style={styles.copy}>
        <Appear when={title} still={still}>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: positive ? theme.success : theme.text, fontFamily: titleFont }]}
          >
            {title}
          </Text>
        </Appear>
        <Text style={[styles.subtitle, { color: theme.mutedText, fontFamily: bodyFont }]}>{subtitle}</Text>
        {phase === 'verifying' ? <ActivityIndicator color={theme.accent} style={styles.spinner} /> : null}
      </View>

      {showSteps && snapshot.stepCount > 1 ? (
        <View style={styles.steps} accessible={false}>
          {Array.from({ length: snapshot.stepCount }, (_, index) => {
            const complete = done || index < snapshot.completedSteps;
            const current = !complete && index === snapshot.completedSteps && inAction;
            return (
              <View
                key={index}
                style={[
                  styles.step,
                  { backgroundColor: complete ? theme.success : current ? theme.accent : theme.track },
                  current ? styles.stepCurrent : null,
                ]}
              />
            );
          })}
        </View>
      ) : null}

      {onCancel ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={strings.cancel}
          hitSlop={12}
          onPress={onCancel}
          style={styles.close}
        >
          <Text style={[styles.closeGlyph, { color: theme.text }]}>✕</Text>
        </Pressable>
      ) : null}

      {panel}
    </View>
  );
}

interface PanelProps {
  theme: FaceScannerTheme;
  title: string;
  message?: string;
  busy?: boolean;
  primary?: string;
  onPrimary?: () => void;
  secondary?: string;
  onSecondary?: () => void;
}

/** A full-screen message with up to two actions: permission, errors, failure. */
function Panel({ theme, title, message, busy, primary, onPrimary, secondary, onSecondary }: PanelProps) {
  return (
    <View style={[styles.panel, { backgroundColor: theme.background }]}>
      {busy ? <ActivityIndicator color={theme.accent} style={styles.spinner} /> : null}
      <Text
        accessibilityRole="header"
        style={[styles.panelTitle, { color: theme.text, fontFamily: theme.titleFontFamily ?? theme.fontFamily }]}
      >
        {title}
      </Text>
      {message ? (
        <Text style={[styles.panelMessage, { color: theme.mutedText, fontFamily: theme.fontFamily }]}>{message}</Text>
      ) : null}
      {primary && onPrimary ? (
        <Pressable
          accessibilityRole="button"
          onPress={onPrimary}
          style={({ pressed }) => [styles.button, { backgroundColor: theme.accent, opacity: pressed ? 0.85 : 1 }]}
        >
          <Text style={[styles.buttonText, { color: theme.onAccent, fontFamily: theme.fontFamily }]}>{primary}</Text>
        </Pressable>
      ) : null}
      {secondary && onSecondary ? (
        <Pressable accessibilityRole="button" onPress={onSecondary} hitSlop={8} style={styles.link}>
          <Text style={[styles.linkText, { color: theme.mutedText, fontFamily: theme.fontFamily }]}>{secondary}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

interface BoundaryProps {
  children: ReactNode;
  fallback: (reset: () => void) => ReactNode;
  onError?: (error: Error) => void;
}

/** Keeps a rendering problem inside the scanner from taking the host screen down. */
class ScannerBoundary extends Component<BoundaryProps, { failed: boolean; attempt: number }> {
  override state = { failed: false, attempt: 0 };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    this.props.onError?.(error);
  }

  reset = (): void => {
    this.setState((state) => ({ failed: false, attempt: state.attempt + 1 }));
  };

  override render(): ReactNode {
    if (this.state.failed) return this.props.fallback(this.reset);
    // Keyed so that "Try again" mounts a fresh scanner, without adding a wrapper view to the layout.
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

/**
 * Drop-in face scanner: camera, guidance, progress and every failure state.
 *
 * ```tsx
 * <FaceScanner mode="enroll" onComplete={(result) => upload(result.photos)} onCancel={goBack} />
 * ```
 */
export function FaceScanner(props: FaceScannerProps) {
  const systemScheme = useColorScheme();
  const theme = resolveTheme(props.theme, props.colorScheme ?? 'auto', systemScheme);
  const strings = resolveStrings(props.strings);
  return (
    <ScannerBoundary
      onError={props.onError}
      fallback={(reset) => (
        <View style={[styles.root, { backgroundColor: theme.background }, props.style]}>
          <Panel
            theme={theme}
            title={strings.failedTitle}
            message={strings.guidance.failed}
            primary={strings.retry}
            onPrimary={reset}
            secondary={props.onCancel ? strings.cancel : undefined}
            onSecondary={props.onCancel}
          />
        </View>
      )}
    >
      <ScannerBody {...props} />
    </ScannerBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  stage: {
    alignItems: 'center',
    marginTop: 24,
  },
  preview: {
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  coach: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  coachSide: {
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coachAbove: {
    height: 16,
    justifyContent: 'flex-end',
    marginBottom: 4,
  },
  coachBelow: {
    height: 16,
    justifyContent: 'flex-start',
    marginTop: 4,
  },
  copy: {
    alignItems: 'center',
    paddingHorizontal: 32,
    minHeight: 96,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 20,
    marginTop: 8,
    textAlign: 'center',
    minHeight: 20,
  },
  spinner: {
    marginTop: 12,
  },
  steps: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
  },
  step: {
    width: 22,
    height: 6,
    borderRadius: 3,
    marginHorizontal: 3,
  },
  stepCurrent: {
    width: 30,
  },
  close: {
    position: 'absolute',
    top: 12,
    left: 16,
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 20,
    fontWeight: '600',
  },
  panel: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  panelTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    textAlign: 'center',
  },
  panelMessage: {
    fontSize: 16,
    lineHeight: 23,
    textAlign: 'center',
    marginTop: 10,
  },
  button: {
    marginTop: 28,
    paddingVertical: 14,
    paddingHorizontal: 32,
    borderRadius: 26,
    minWidth: 180,
    alignItems: 'center',
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '600',
  },
  link: {
    marginTop: 18,
    padding: 6,
  },
  linkText: {
    fontSize: 15,
    fontWeight: '500',
  },
});
