'use strict';

/**
 * Stand-ins for react-native, react-native-vision-camera and the face detector
 * so the real <FaceScanner> can be rendered and driven in Node.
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
    permission: 'granted',
    /** What the next permission request resolves to, and how long the prompt stays up. */
    permissionAnswer: 'granted',
    permissionDelayMs: 0,
    permissionRequests: 0,
    settingsOpened: 0,
    device: { id: 'front-0', position: 'front' },
    appStateListeners: new Set(),
    appState: 'active',
    announcements: [],
    /** Props of the mounted camera, or null. */
    camera: null,
    cameraMounts: 0,
    cameraThrows: false,
    photos: [],
    takePhoto: null,
    frame: makeFrame(128),
  };
}

/** A 640x480 camera frame whose luma plane is uniformly `luma` (0..255). */
function makeFrame(luma) {
  return {
    width: 640,
    height: 480,
    pixelReads: 0,
    toArrayBuffer() {
      this.pixelReads += 1;
      return new Uint8Array(640 * 480).fill(luma).buffer;
    },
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
  },
  useColorScheme: () => world.scheme,
  useWindowDimensions: () => world.window,
  Animated: {
    Value: AnimatedValue,
    View: host('Animated.View'),
    timing: (value, config) => ({
      start: () => value.setValue(config.toValue),
      stop: () => undefined,
    }),
  },
  Easing: { out: (fn) => fn, cubic: (t) => t },
};

class VisionCamera {
  static getCameraPermissionStatus() {
    return world.permission;
  }
  static requestCameraPermission() {
    world.permissionRequests += 1;
    return new Promise((resolve) => {
      const settle = () => {
        world.permission = world.permissionAnswer;
        resolve(world.permission);
      };
      if (world.permissionDelayMs > 0) setTimeout(settle, world.permissionDelayMs);
      else settle();
    });
  }
}

const visionCamera = {
  Camera: VisionCamera,
  useCameraDevice: () => world.device,
};

function DetectorCamera({ ref, ...props }) {
  if (world.cameraThrows) throw new Error('camera exploded');
  React.useImperativeHandle(ref, () => ({
    takePhoto: (options) => {
      const index = world.photos.length;
      world.photos.push(options);
      if (world.takePhoto) return world.takePhoto(options, index);
      return Promise.resolve({
        path: `/tmp/photo-${index}.jpg`,
        width: 1080,
        height: 1440,
        isMirrored: true,
        orientation: 'portrait',
        isRawPhoto: false,
      });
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

const faceDetector = { Camera: DetectorCamera };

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

module.exports = { world, resetWorld, makeFrame };
