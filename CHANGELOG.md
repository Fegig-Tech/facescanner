# Changelog

Both packages, `@fegig-tech/facescanner-react-native` and `@fegig-tech/facescanner-web`, are released together under the same version.

## [Unreleased]

## [0.1.0]

First release.

### Added

- **Three flows:** `enroll` (photos from the left, right and above, plus a frontal photo), `authenticate` (a blink or a smile, picked at random, and a frontal photo) and `liveness` (three random actions and a frontal photo). Every preset can be overridden with `actions`, `actionCount`, `captureActions` and `finalCapture`.
- **Actions:** `blink`, `smile`, `turn_left`, `turn_right`, `look_up`, `look_down`, `nod`. Each is detected as a change over time (a blink is open, closed, open; a smile needs a neutral face first; a turn starts from the centre), so a still image passes none of them.
- **Random order** per session, with at least one expression and one head movement when two or more actions are asked. `authenticate` asks for one expression. A fixed sequence (`randomize: false`) and a `sessionId` support sequences issued by a server; a fixed sequence is never changed on the device.
- **Head-shaped oval** frame with guidance for every framing problem: no face, off-centre, move closer to the camera, move away from the camera, more than one face, look straight.
- **Lighting check:** brightness is measured from the camera and the user is asked to find better light when it is too dark or washed out (`lightCheck`, `thresholds.minBrightness`, `thresholds.maxBrightness`). After `timing.lightPatienceMs` it carries on in the light there is.
- **Continuity:** losing the face, a different face appearing, or the camera going quiet starts the session over and discards earlier photos.
- **Timeouts:** each action has a time limit; in `authenticate` and `liveness` a timed-out action is replaced by another of the same kind (an expression is never traded for a head movement). Too many timeouts or restarts end the attempt with a reason.
- **Validated configuration:** every threshold and timing is checked when the scanner starts; a missing value keeps its default and an unusable one throws, naming the field.
- **Eye thresholds that adapt** to people whose open eyes read low (glasses, narrower eyes, backlight).
- **`verify` hook:** the scanner shows a "checking" state while your backend decides, then success or a failure screen with retry.
- **Result:** photos labelled by action, the frontal selfie, per-step durations, timeouts, restarts, substitutions, measured brightness and the SDK version.
- **Theming and text:** colours, fonts and every string can be overridden; guidance is announced to screen readers.
- **React Native package:** `FaceScanner` component, `useScanSession` hook, ML Kit adapter, a progress ring drawn with plain views (no SVG, Skia or Reanimated), camera permission handling including the route to system settings.
- **Web package:** `mountFaceScanner` (framework-free), MediaPipe Face Landmarker adapter loaded on demand, self-hosting options for the WASM and model.
- **Headless use:** `LivenessEngine` and `ScanSession` for custom interfaces or other detectors.
