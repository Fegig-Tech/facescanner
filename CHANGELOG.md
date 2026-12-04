# Changelog

Both packages, `react-native-liveness` and `liveness-web`, are released together under the same version.

## [Unreleased]

## [1.0.2] - 2026-12-04

### Changed

- `liveness-web` now installs MediaPipe (`@mediapipe/tasks-vision`) itself, pinned to exactly the version it is tested with (1.3.0). Before, the app installed MediaPipe, and a new MediaPipe release put the JavaScript out of step with the WASM the scanner downloads, which is what 1.0.1 had to fix. Install with `npm install liveness-web`; if you installed `@mediapipe/tasks-vision` only for this package, you can remove it.

## [1.0.1] - 2026-12-04

### Changed

- MediaPipe 1.3.0: the web scanner now loads the 1.3.0 WASM by default and asks for `@mediapipe/tasks-vision` ^1.3.0, the version a fresh install gets since its release on 3 December. Version 1.0.0 still loaded the 1.2.3 WASM, which does not match a fresh install.
- Shorter status notes and image captions in the READMEs. The scanner works on Android and in current browsers, and may not be stable on some iOS devices yet.
- Releases are now staged on npm by the release workflow through trusted publishing, and go live once a maintainer approves them.

## [1.0.0] - 2026-12-03

First release, published as `react-native-liveness` and `liveness-web`. The same code was briefly published as `@fegig-tech/facescanner-react-native` and `@fegig-tech/facescanner-web`; those names are deprecated.

### Added

- **Three flows:** `enroll` (photos from the left, right and above, plus a frontal photo), `authenticate` (a blink or a smile, picked at random, and a frontal photo) and `liveness` (three random actions and a frontal photo). Every preset can be overridden with `actions`, `actionCount`, `captureActions` and `finalCapture`.
- **Actions:** `blink`, `smile`, `turn_left`, `turn_right`, `look_up`, `look_down`, `nod`. Each is detected as a change over time (a blink is open, closed, open; a smile needs a neutral face first; a turn starts from the centre), so a still image passes none of them.
- **Your own poses:** `sequence` runs exactly the actions you list, in your order (shorthand for `actions` with `randomize: false`).
- **Random order** per session, with at least one expression and one head movement when two or more actions are asked. `authenticate` asks for one expression. A fixed sequence (`randomize: false`) and a `sessionId` support sequences issued by a server; a fixed sequence is never changed on the device.
- **Head-shaped oval** frame with guidance for every framing problem: no face, off-centre, move closer to the camera, move away from the camera, more than one face, look straight.
- **Lighting check:** the user is asked to find better light when it is too dark or washed out (`lightCheck`, `thresholds.minBrightness`, `thresholds.maxBrightness`). On React Native the level comes from the camera's own exposure read-out (ISO and shutter time) when the camera reports it, and otherwise from a tiny (32 px) snapshot of the preview taken about once a second (Android; many Android front cameras do not report exposure). If neither is available the scan runs without the check. After `timing.lightPatienceMs` it carries on in the light there is.
- **Continuity:** losing the face, a different face appearing, or the camera going quiet starts the session over and discards earlier photos.
- **Timeouts:** each action has a time limit; in `authenticate` and `liveness` a timed-out action is replaced by another of the same kind (an expression is never traded for a head movement). Too many timeouts or restarts end the attempt with a reason.
- **Validated configuration:** every threshold and timing is checked when the scanner starts; a missing value keeps its default and an unusable one throws, naming the field.
- **Eye thresholds that adapt** to people whose open eyes read low (glasses, narrower eyes, backlight).
- **`verify` hook:** the scanner shows a "checking" state while your backend decides, then success or a failure screen with retry.
- **Result:** photos labelled by action, the frontal selfie, per-step durations, timeouts, restarts, substitutions, the measured light level (0..1, or null) and the SDK version. React Native photos are JPEG files with the upright `width` and `height`, the stored `orientation` and `isMirrored`; `photoResolution` (default 1440 x 1920) and `photoQuality` (default 0.9) set their size and quality.
- **Theming and text:** colours, fonts and every string can be overridden; guidance is announced to screen readers.
- **React Native package:** `FaceScanner` component, `useScanSession` hook, ML Kit adapter, camera permission handling including the route to system settings. Built on VisionCamera v5 (`react-native-vision-camera` 5.0.10 or later, `react-native-vision-camera-face-detector` 2.x, `react-native-nitro-modules`, `react-native-nitro-image`). Face detection runs natively as a camera output and hands faces to JavaScript, so the app needs no worklets library, Babel plugin, Reanimated or Skia, and no `babel.config.js` changes. Needs React 19 and React Native 0.78 or later and, on iOS, a deployment target of 15.5 or later; Android works with the default Expo minimum SDK. Run on a physical Android phone; not yet run on an iOS device.
- **Expressive React Native UI:** the progress ring follows the head while an action is carried out; a line-drawn coach face under the oval mirrors the user's head, blinks and smiles and shows arrows for turn, look and nod actions; a pulse and ripple when a step passes, a shutter flash, sliding guidance text, a success tick and a breathing ring while waiting for a face. All of it is plain views and React Native's built-in Animated. Props `showCoach` and `animations`; decorative motion is left out when the system "reduce motion" setting is on.
- **The same motion on the web:** the web scanner's ring follows the head too, with the coach, arrows, ripple, shutter flash and tick, in plain CSS; `showCoach` and `animations` switch them off, and `prefers-reduced-motion` is honoured.
- **Live readings:** `engine.getLive()` returns a `LiveReading` (face position relative to the oval, head angles, eyes and smile, `actionProgress`) on every frame without triggering renders. The package exports `FaceCoach`, `DirectionHint`, `useCoach`, `hintDirection`, `useReducedMotion` and `ProgressRing` (which accepts an `animated` value) for custom UIs.
- **`cameraProps`** is `Partial<CameraViewProps>` of VisionCamera v5; the props the scanner sets itself (`device`, `outputs`, `mirrorMode`, `resizeMode`, `isActive`, `ref`, `style`, `onError`) are ignored.
- **Web package:** `mountFaceScanner` (framework-free), MediaPipe Face Landmarker adapter loaded on demand, self-hosting options for the WASM and model.
- **Headless use:** `LivenessEngine` and `ScanSession` for custom interfaces or other detectors.
