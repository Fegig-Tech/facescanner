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
  AppState,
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
  type CameraPermissionStatus,
  type CameraProps,
  type Frame,
  Camera as VisionCamera,
  useCameraDevice,
} from 'react-native-vision-camera';
import { Camera, type Face } from 'react-native-vision-camera-face-detector';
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
import { lumaBrightness } from '../core/light';
import { useScanSession } from '../react/useScanSession';
import { ProgressRing } from './ProgressRing';
import { defaultYawSign, detectionOptions, fromMLKitFace } from './mlkit';
import { type FaceScannerTheme, resolveTheme } from './theme';

/** A photo written to the device's temporary directory. */
export interface NativePhoto {
  /** Absolute file path. */
  path: string;
  /** The same file as a `file://` URI, ready for `<Image>` or an upload. */
  uri: string;
  width: number;
  height: number;
  isMirrored: boolean;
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
   * Measure scene brightness from the camera frames and ask the user to find
   * better light when it is too dark or washed out. Default true.
   */
  lightCheck?: boolean;
  /** Show the row of step markers. Default true. */
  showSteps?: boolean;
  /** Offer "Try again" on the failure screen. Default true. */
  allowRetry?: boolean;
  /** Swap left and right. Use when "turn left" completes on a right turn on your device. */
  invertYaw?: boolean;
  /** 'accurate' (default) or 'fast' ML Kit detection. */
  performanceMode?: 'fast' | 'accurate';
  /** Play the system shutter sound when a photo is taken. Default false. */
  shutterSound?: boolean;
  /**
   * Extra props for the underlying VisionCamera, e.g. `format` or
   * `photoQualityBalance`. Props the scanner's geometry and left/right logic
   * depend on (`isMirrored`, `resizeMode`, `pixelFormat`, `frameProcessor`,
   * and the ones it sets itself) are ignored.
   */
  cameraProps?: Partial<CameraProps>;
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
/** How often brightness is sampled. Reading a frame's pixels is a copy, so not every frame. */
const LIGHT_INTERVAL_MS = 700;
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
function useCameraAccess(): { status: CameraPermissionStatus; request: () => Promise<void> } {
  const [status, setStatus] = useState<CameraPermissionStatus>(() => VisionCamera.getCameraPermissionStatus());
  const askedOnMount = useRef(false);

  /** Called from the "Allow camera" button. */
  const request = useCallback(async () => {
    const startedAt = Date.now();
    const answer = await VisionCamera.requestCameraPermission();
    setStatus(answer);
    // The system prompt never appeared, so access can only be changed in settings.
    if (answer !== 'granted' && Date.now() - startedAt < INSTANT_DENIAL_MS) {
      await Linking.openSettings();
    }
  }, []);

  // Ask once when the scanner opens. Settings are only ever opened from a tap.
  useEffect(() => {
    if (askedOnMount.current) return;
    askedOnMount.current = true;
    if (status === 'granted' || status === 'restricted') return;
    VisionCamera.requestCameraPermission().then(setStatus, () => undefined);
  }, [status]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') setStatus(VisionCamera.getCameraPermissionStatus());
    });
    return () => subscription.remove();
  }, []);

  return { status, request };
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
  const device = useCameraDevice('front');
  const cameraRef = useRef<VisionCamera>(null);
  const [cameraKey, setCameraKey] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const shutterSound = props.shutterSound ?? false;
  const capture = useCallback(async (): Promise<NativePhoto> => {
    const camera = cameraRef.current;
    if (!camera) throw new Error('The camera is not ready');
    const photo = await camera.takePhoto({ flash: 'off', enableShutterSound: shutterSound });
    return {
      path: photo.path,
      uri: toFileUri(photo.path),
      width: photo.width,
      height: photo.height,
      isMirrored: photo.isMirrored,
      orientation: photo.orientation,
    };
  }, [shutterSound]);

  const granted = access.status === 'granted';
  const session = useScanSession<NativePhoto>({
    config: pickConfig(props),
    capture,
    discard: props.onDiscardPhoto,
    verify,
    onComplete,
    onFailure,
    onEvent,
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

  // The detector rebuilds its native pipeline whenever these change identity,
  // so both must stay stable across renders.
  const faceDetectionOptions = useMemo(() => detectionOptions(performanceMode), [performanceMode]);
  const yawSign = (props.invertYaw ? -1 : 1) * defaultYawSign(Platform.OS);
  const yawSignRef = useRef(yawSign);
  yawSignRef.current = yawSign;
  const frameRef = useRef({
    aspect: undefined as number | undefined,
    width: 0,
    height: 0,
    tries: 0,
    lightAt: 0,
    lightBroken: false,
  });

  const handleFaces = useCallback(
    (faces: Face[], frame: Frame) => {
      const info = frameRef.current;
      // Read the frame size once. The frame is only valid inside this callback,
      // and the read can throw if it was already released.
      if (info.aspect === undefined && info.tries < 10) {
        info.tries += 1;
        try {
          const width = frame.width;
          const height = frame.height;
          if (width > 0 && height > 0) {
            info.width = width;
            info.height = height;
            info.aspect = Math.max(width, height) / Math.min(width, height);
          }
        } catch {
          // Fall back to the engine's default aspect.
        }
      }
      // Brightness: a few hundred luma samples, a couple of times a second.
      if (lightCheckRef.current && !info.lightBroken && info.width > 0) {
        const now = Date.now();
        if (now - info.lightAt >= LIGHT_INTERVAL_MS) {
          info.lightAt = now;
          try {
            const pixels = new Uint8Array(frame.toArrayBuffer());
            engineRef.current.setBrightness(lumaBrightness(pixels, info.width, info.height));
          } catch {
            // This device cannot hand frame pixels to JS. Carry on without the check.
            info.lightBroken = true;
            engineRef.current.setBrightness(null);
          }
        }
      }

      const observations: FaceObservation[] = [];
      for (const face of faces) {
        const observation = fromMLKitFace(face, {
          yawSign: yawSignRef.current === 1 ? 1 : -1,
          frameWidth: info.width,
          frameHeight: info.height,
        });
        if (observation) observations.push(observation);
      }
      feed(observations, info.aspect);
    },
    [feed],
  );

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
    frameRef.current = { aspect: undefined, width: 0, height: 0, tries: 0, lightAt: 0, lightBroken: false };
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

  // A head-shaped oval: `ovalWidth` wide and `aspect` times as tall.
  const aspect = engine.config.previewAspect;
  const ovalWidth = even(
    props.previewSize ?? Math.max(150, Math.min(window.width * 0.62, (window.height * 0.4) / aspect, 280)),
  );
  const ovalHeight = Math.round(ovalWidth * aspect);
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
    isMirrored: _isMirrored,
    resizeMode: _resizeMode,
    pixelFormat: _pixelFormat,
    frameProcessor: _frameProcessor,
    ...extraCameraProps
  } = props.cameraProps ?? {};

  const ringColor = failed ? theme.danger : done ? theme.success : theme.accent;
  const positive = done || (phase === 'scanning' && snapshot.guidance === 'action_passed');
  const titleFont = theme.titleFontFamily ?? theme.fontFamily;
  const bodyFont = theme.fontFamily;

  const showCamera = granted && device != null && cameraError === null;
  const cameraActive = showCamera && active && appActive && phase === 'scanning';

  let panel: ReactNode = null;
  if (access.status !== 'granted') {
    panel =
      access.status === 'not-determined' ? (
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
                photoQualityBalance="speed"
                {...extraCameraProps}
                key={cameraKey}
                ref={cameraRef}
                style={StyleSheet.absoluteFill}
                device={device}
                isActive={cameraActive}
                photo
                // Left/right detection and the framing maths assume exactly these two.
                isMirrored
                resizeMode="cover"
                enableZoomGesture={false}
                faceDetectionOptions={faceDetectionOptions}
                faceDetectionCallback={handleFaces}
                onError={handleCameraError}
              />
            ) : null}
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
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <ProgressRing
              size={ringWidth}
              aspect={aspect}
              thickness={RING_THICKNESS}
              progress={done ? 1 : snapshot.progress}
              color={ringColor}
              trackColor={theme.track}
            />
          </View>
        </View>
      </View>

      <View style={styles.copy}>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: positive ? theme.success : theme.text, fontFamily: titleFont }]}
        >
          {title}
        </Text>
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
