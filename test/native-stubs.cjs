'use strict';

/**
 * Stand-ins for react-native, react-native-vision-camera (v5) and the face
 * detector (v2) so the real <FaceScanner> can be rendered and driven in Node.
 *
 * `world` is the test's handle on the fake device: permission status, the
 * camera's current props, photos taken, and so on.
 */

const Module = require('node:module');
const React = require('react');

// The scanner keeps time with performance.now(), which never runs backwards.
// Tests move time by mocking Date, so tie the two together here.
performance.now = () => Date.now();

function freshWorld() {
  return {
    os: 'android',
    scheme: 'light',
    window: { width: 390, height: 844 },
    permission: 'authorized',
    /** What the next permission request resolves to, and how long the prompt stays up. */
    permissionAnswer: 'authorized',
    permissionDelayMs: 0,
    permissionRequests: 0,
    settingsOpened: 0,
    device: { id: 'front-0', position: 'front', lensAperture: 2 },
    /** When true the camera list arrives a moment later, as it does on a real phone. */
    deviceListIsSlow: false,
    deviceListeners: new Set(),
    appStateListeners: new Set(),
    appState: 'active',
    announcements: [],
    /** Props of the mounted camera, or null. */
    camera: null,
    cameraMounts: 0,
    cameraThrows: false,
    /** False while the preview has not been laid out, when positions cannot be mapped yet. */
    previewReady: true,
    /** Size of the preview on screen in points. The test driver reads it from the rendered tree. */
    view: { width: 242, height: 315 },
    /** The upright image the detector analyses. The preview shows its centre, scaled to fill. */
    frame: { width: 480, height: 640 },
    /** What the camera says about its exposure. `reads` counts how often it was asked. */
    exposure: { iso: 200, exposureDuration: 1 / 60, reads: 0 },
    /**
     * What a snapshot of the preview looks like: one grey level (0..255) everywhere.
     * `broken` makes snapshots fail, as on a platform that cannot take them.
     */
    snapshot: { grey: 128, format: 'RGBA', broken: false, taken: 0, released: 0 },
    /** Every face-detector output created, with the options it was given. */
    detectors: [],
    photoOutputs: [],
    photos: [],
    takePhoto: null,
  };
}

const world = freshWorld();
function resetWorld() {
  const next = freshWorld();
  for (const key of Object.keys(world)) delete world[key];
  Object.assign(world, next);
}

function host(name) {
  const Host = ({ children, ...props }) => React.createElement(name, props, children);
  Host.displayName = name;
  return Host;
}

class AnimatedValue {
  constructor(value) {
    this.value = value;
  }
  setValue(value) {
    this.value = value;
  }
  interpolate(config) {
    return { __interpolation: config, of: this };
  }
}

const animation = (apply) => ({
  start: (done) => {
    apply();
    if (done) done({ finished: true });
  },
  stop: () => undefined,
  reset: () => undefined,
});

const reactNative = {
  View: host('View'),
  Text: host('Text'),
  ActivityIndicator: host('ActivityIndicator'),
  Pressable: ({ children, style, ...props }) =>
    React.createElement(
      'Pressable',
      { ...props, style: typeof style === 'function' ? style({ pressed: false }) : style },
      children,
    ),
  StyleSheet: {
    create: (styles) => styles,
    absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    flatten: (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean)),
  },
  Platform: {
    get OS() {
      return world.os;
    },
  },
  AppState: {
    get currentState() {
      return world.appState;
    },
    addEventListener(_type, listener) {
      world.appStateListeners.add(listener);
      return { remove: () => world.appStateListeners.delete(listener) };
    },
  },
  Linking: {
    openSettings: async () => {
      world.settingsOpened += 1;
    },
  },
  AccessibilityInfo: {
    announceForAccessibility: (text) => world.announcements.push(text),
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove: () => undefined }),
  },
  Vibration: { vibrate: () => undefined },
  useColorScheme: () => world.scheme,
  useWindowDimensions: () => world.window,
  Animated: {
    Value: AnimatedValue,
    View: host('Animated.View'),
    Text: host('Animated.Text'),
    timing: (value, config) => animation(() => value.setValue(config.toValue)),
    spring: (value, config) => animation(() => value.setValue(config.toValue)),
    sequence: (steps) => animation(() => steps.forEach((step) => step.start())),
    parallel: (steps) => animation(() => steps.forEach((step) => step.start())),
    loop: () => animation(() => undefined),
    delay: () => animation(() => undefined),
  },
  Easing: {
    out: (fn) => fn,
    in: (fn) => fn,
    inOut: (fn) => fn,
    cubic: (t) => t,
    quad: (t) => t,
    sin: (t) => t,
    linear: (t) => t,
    back: () => (t) => t,
  },
};

/** A promise that settles at once, so a test does not have to wait for the camera list. */
function now(value) {
  return {
    then(resolve) {
      resolve(value);
    },
  };
}

/** An in-memory picture, as react-native-nitro-image hands out. */
function image(width, height) {
  const { grey, format } = world.snapshot;
  return {
    width,
    height,
    resizeAsync: async (w, h) => image(w, h),
    toRawPixelDataAsync: async () => {
      const bytes = new Uint8Array(Math.round(width) * Math.round(height) * format.length);
      for (let at = 0; at < bytes.length; at += 1) bytes[at] = 'AX'.includes(format[at % format.length]) ? 255 : grey;
      return { buffer: bytes.buffer, width, height, pixelFormat: format };
    },
    dispose() {
      world.snapshot.released += 1;
    },
  };
}

function PreviewCamera({ ref, ...props }) {
  if (world.cameraThrows) throw new Error('camera exploded');
  React.useImperativeHandle(ref, () => ({
    get controller() {
      return {
        get iso() {
          world.exposure.reads += 1;
          return world.exposure.iso;
        },
        get exposureDuration() {
          return world.exposure.exposureDuration;
        },
      };
    },
    takeSnapshot() {
      world.snapshot.taken += 1;
      if (world.snapshot.broken) return Promise.reject(new Error('Snapshots are not supported'));
      return Promise.resolve(image(world.view.width * 3, world.view.height * 3));
    },
    /**
     * Camera coordinates here are fractions of the upright frame. The preview
     * shows the centre of that frame, scaled to fill, as a mirror image.
     */
    convertCameraPointToViewPoint(point) {
      if (!world.previewReady) throw new Error('Camera Preview is not yet ready!');
      const { width: viewWidth, height: viewHeight } = world.view;
      const { width: frameWidth, height: frameHeight } = world.frame;
      const scale = Math.max(viewWidth / frameWidth, viewHeight / frameHeight);
      const x = (viewWidth - frameWidth * scale) / 2 + point.x * frameWidth * scale;
      const y = (viewHeight - frameHeight * scale) / 2 + point.y * frameHeight * scale;
      return { x: viewWidth - x, y };
    },
  }));
  React.useEffect(() => {
    world.cameraMounts += 1;
    return () => {
      world.camera = null;
    };
  }, []);
  world.camera = props;
  return React.createElement('Camera', { isActive: props.isActive });
}

const visionCamera = {
  Camera: PreviewCamera,
  VisionCamera: {
    get cameraPermissionStatus() {
      return world.permission;
    },
    requestCameraPermission() {
      world.permissionRequests += 1;
      return new Promise((resolve) => {
        const settle = () => {
          world.permission = world.permissionAnswer;
          resolve(world.permission === 'authorized');
        };
        if (world.permissionDelayMs > 0) setTimeout(settle, world.permissionDelayMs);
        else settle();
      });
    },
  },
  CommonResolutions: { FHD_4_3: { width: 1440, height: 1920 } },
  getDefaultCameraDevice(position) {
    const device = position === 'front' ? world.device : undefined;
    return world.deviceListIsSlow ? Promise.resolve(device) : now(device);
  },
  addOnCameraDevicesChangedListener(listener) {
    world.deviceListeners.add(listener);
    return { remove: () => world.deviceListeners.delete(listener) };
  },
  usePhotoOutput(options) {
    return React.useMemo(() => {
      const output = {
        kind: 'photo',
        options,
        capturePhotoToFile(settings) {
          const index = world.photos.length;
          world.photos.push(settings);
          if (world.takePhoto) return world.takePhoto(settings, index);
          return Promise.resolve({
            filePath: `/tmp/photo-${index}.jpg`,
            width: 1080,
            height: 1440,
            isMirrored: true,
            orientation: 'up',
            timestamp: 0,
            isRawPhoto: false,
            containerFormat: 'jpeg',
          });
        },
      };
      world.photoOutputs.push(output);
      return output;
    }, [JSON.stringify(options)]);
  },
};

const faceDetector = {
  createFaceDetectorOutput(options) {
    const output = { kind: 'faces', options };
    world.detectors.push(output);
    return output;
  },
};

const stubs = {
  'react-native': reactNative,
  'react-native-vision-camera': visionCamera,
  'react-native-vision-camera-face-detector': faceDetector,
};

const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return originalLoad.call(this, request, ...rest);
};

module.exports = { world, resetWorld };
