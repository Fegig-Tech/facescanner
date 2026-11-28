# React Native Face Liveness Detection, Face Enrollment and Face Authentication

[![npm](https://img.shields.io/npm/v/@fegig-tech/facescanner-react-native.svg)](https://www.npmjs.com/package/@fegig-tech/facescanner-react-native)
[![license](https://img.shields.io/npm/l/@fegig-tech/facescanner-react-native.svg)](./LICENSE)
[![types](https://img.shields.io/badge/types-TypeScript-blue.svg)](https://www.typescriptlang.org/)

**FaceScanner** is a lightweight, open-source face scanning SDK for **React Native and Expo** (iOS and Android). One component gives your app a liveness check, a guided face enrollment and a quick face authentication scan, all running on the device.

It is built for fintech, KYC onboarding, account recovery and any app that needs to know a real person is in front of the camera.

- **Three flows in one component:** enroll a face from several angles, authenticate with a scan that takes a few seconds, or run a standalone liveness check.
- **Runs on the device.** No account, no API key, no per-check fee. Nothing is uploaded unless you upload it.
- **Small.** About 14 kB gzipped of JavaScript and no native dependencies of its own beyond the camera stack you already use. No Skia, SVG, Reanimated or styling library.
- **Guides the user:** head-shaped oval, "move closer", "move away", "too dark", "hold still", a progress ring and step markers.
- **Harder to fool than a simple gesture check:** random action order, actions detected as changes over time, one-person continuity, and a hook to verify on your server.
- **Yours to restyle and translate:** theme, fonts and every string.

> Looking for the browser version? Use [`@fegig-tech/facescanner-web`](https://www.npmjs.com/package/@fegig-tech/facescanner-web). The two packages are separate so they cannot be mixed up.

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [The three flows](#the-three-flows)
- [What you get back](#what-you-get-back)
- [Verifying on your server](#verifying-on-your-server)
- [Props](#props)
- [Guidance the user sees](#guidance-the-user-sees)
- [Translate and restyle](#translate-and-restyle)
- [Build your own UI](#build-your-own-ui)
- [Security: what this does and does not do](#security-what-this-does-and-does-not-do)
- [Compatibility](#compatibility)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)

## Install

```sh
npm install @fegig-tech/facescanner-react-native \
  react-native-vision-camera@^4 \
  react-native-vision-camera-face-detector@^1.9 \
  react-native-worklets-core
```

Add the worklets plugin to `babel.config.js` (required by VisionCamera frame processors):

```js
module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    plugins: ['react-native-worklets-core/plugin'],
  };
};
```

**Expo:** add the camera plugin to `app.json` and raise the Android minimum SDK to 26 (the face detector requires it; `npx expo install expo-build-properties`). Then make a development build (`npx expo run:android` / `npx expo run:ios`). It does not run in Expo Go, because the camera and ML Kit are native code.

```json
{
  "expo": {
    "plugins": [
      ["react-native-vision-camera", { "cameraPermissionText": "$(PRODUCT_NAME) uses the camera to check that it is really you." }],
      ["expo-build-properties", { "android": { "minSdkVersion": 26 } }]
    ]
  }
}
```

**Bare React Native:** add `NSCameraUsageDescription` to `Info.plist` and the `CAMERA` permission to `AndroidManifest.xml`, set `minSdkVersion = 26` in `android/build.gradle`, then `pod install`.

**React 18 or 19?** With React 19 (React Native 0.78+) use face detector 1.9 or 1.10. With React 18 use face detector 1.8.x: newer versions pass the camera `ref` in a way only React 19 supports, and photos cannot be taken without it.

## Quick start

```tsx
import { FaceScanner } from '@fegig-tech/facescanner-react-native';

export function LivenessScreen({ navigation }) {
  return (
    <FaceScanner
      mode="liveness"
      onComplete={(result) => {
        // result.selfie.uri is a file:// URI you can show or upload
        navigation.replace('Done', { selfie: result.selfie?.uri });
      }}
      onCancel={() => navigation.goBack()}
    />
  );
}
```

The scanner fills its parent, asks for camera permission, and handles denied access, a missing camera, camera errors, failures and retries on its own. Wrap it in a safe-area view if your screen has no header.

## The three flows

| `mode` | What the user does | Photos you get |
| --- | --- | --- |
| `enroll` | Turns left, turns right, raises their head, blinks and smiles, in a random order, then looks straight ahead | One per direction (left, right, up) and a frontal photo |
| `authenticate` | Blinks or smiles (picked at random), then looks straight ahead. The shortest flow: a few seconds | A frontal photo |
| `liveness` | Three random actions, then looks straight ahead | A frontal photo |

```tsx
// Register a face: pose photos plus a frontal reference photo
<FaceScanner mode="enroll" onComplete={(r) => uploadEnrollment(r.photos)} />

// Quick scan later, checked against the enrolled face by your backend
<FaceScanner mode="authenticate" verify={(r) => api.verifyFace(userId, r)} onComplete={unlock} />
```

Every preset can be changed:

```tsx
<FaceScanner
  mode="liveness"
  actions={['blink', 'turn_left', 'turn_right', 'nod']} // what to draw from
  actionCount={2}                                        // how many to ask for
  captureActions="all"                                   // photo after every action
/>
```

Available actions: `blink`, `smile`, `turn_left`, `turn_right`, `look_up`, `look_down`, `nod`. With two or more actions the scanner always mixes an expression (blink, smile) with a head movement. Expressions are the ones a printed photo cannot do, which is why the one-action `authenticate` flow asks for an expression.

`actionCount={0}` gives a plain framed photo with no action at all. That proves nothing about liveness; use it only where another check does that job.

## What you get back

`onComplete` receives the photos and the facts of the session:

```ts
{
  sessionId: 'fs_m3k2x1_0a8f3kd',   // or the id you passed in
  mode: 'enroll',
  photos: [
    { uri: 'file:///…/a.jpg', path: '/…/a.jpg', width: 1080, height: 1440, kind: 'action', action: 'turn_left', capturedAt: 1764331200000 },
    { uri: 'file:///…/d.jpg', kind: 'final', action: null, /* … */ },
  ],
  selfie: { /* the frontal photo, same object as the last entry above */ },
  steps: [{ action: 'turn_left', durationMs: 1840, timeouts: 0, captured: true }, /* … */],
  durationMs: 17420,
  timeouts: 0,        // actions that ran out of time
  restarts: 0,        // times the flow started over (face lost or changed)
  substitutions: 0,   // actions swapped after a timeout
  brightness: 0.46,   // scene brightness 0..1, or null if it could not be measured
  score: 1,           // 1 = no friction at all. Not a spoof probability.
  sdkVersion: '0.1.0',
}
```

Photos are files in the app's temporary directory. Upload or copy the ones you need. They are mirrored like the preview (`isMirrored` is true), the way a selfie normally is.

## Verifying on your server

For anything that matters (opening an account, moving money), the decision should be made by your backend, not by the phone. A phone can be rooted, an app can be modified, and a camera feed can be replaced. Use the device flow for the user experience and the server for the verdict:

```tsx
<FaceScanner
  mode="authenticate"
  sessionId={session.id}              // issued by your server, single use, short lived
  actions={session.actions}           // optional: the sequence your server chose
  randomize={false}                   // run it exactly as given; it is never changed on the device
  verify={async (result) => {
    const body = new FormData();
    body.append('sessionId', result.sessionId);
    body.append('facts', JSON.stringify({ steps: result.steps, durationMs: result.durationMs }));
    body.append('selfie', { uri: result.selfie.uri, name: 'selfie.jpg', type: 'image/jpeg' });
    const response = await fetch(`${API}/face/verify`, { method: 'POST', body });
    return (await response.json()).match === true;
  }}
  onComplete={() => navigation.replace('Home')}
/>
```

While `verify` runs the scanner shows a "Checking" state. Resolve `true` to accept. Resolving `false` or throwing shows the failure screen with **Try again**.

On the server, check that the session id is one you issued and has not been used, that the reported sequence is the one you sent, and that the durations are plausible. Then run your own face match against the enrolled photo (for example AWS Rekognition `CompareFaces`, or a self-hosted model) and, if you need certified spoof detection, a server-side liveness service.

## Props

| Prop | Type | Default | Purpose |
| --- | --- | --- | --- |
| `mode` | `'enroll' \| 'authenticate' \| 'liveness'` | `'liveness'` | Which flow to run |
| `onComplete` | `(result) => void` | required | The scan (and `verify`, if given) succeeded |
| `onFailure` | `(failure) => void` | | The attempt ended without success. `failure.reason` is `timeout`, `face_lost`, `capture_failed`, `session_expired`, `rejected` or `verify_error` |
| `onCancel` | `() => void` | | Shows a close button and a cancel action |
| `onEvent` | `(event) => void` | | Every engine event, for analytics or haptics |
| `onError` | `(error) => void` | | Camera or rendering errors |
| `verify` | `(result) => boolean \| Promise<boolean>` | | Accept or reject the finished scan |
| `active` | `boolean` | `true` | Set `false` while the screen is not focused to release the camera |
| `actions` | `LivenessAction[]` | by mode | Actions to draw from, or the exact sequence with `randomize={false}` |
| `actionCount` | `number` | by mode | How many actions to ask for |
| `randomize` | `boolean` | `true` | Shuffle and pick actions per session |
| `sessionId` | `string` | generated | Your own session identifier, echoed in the result |
| `captureActions` | `'none' \| 'poses' \| 'all'` | by mode | Which actions get a photo |
| `finalCapture` | `boolean` | `true` | Take the frontal photo at the end |
| `lightCheck` | `boolean` | `true` | Measure brightness and ask for better light when needed. After `timing.lightPatienceMs` (6 s) it carries on in the light there is |
| `maxTimeouts` | `number` | `2` | Fail after more than this many actions time out |
| `maxRestarts` | `number` | `3` | Fail after starting over more than this many times |
| `substituteOnTimeout` | `boolean` | by mode | After a timeout, ask for another action of the same kind (a blink for a smile, never a head turn for an expression). Not available with `randomize={false}` |
| `thresholds` | `Partial<Thresholds>` | | Fine-tune detection (face size, angles, brightness…) |
| `timing` | `Partial<Timing>` | | Fine-tune timing (`actionTimeoutMs`, `sessionTimeoutMs`…) |
| `allowRetry` | `boolean` | `true` | Offer "Try again" on the failure screen |
| `showSteps` | `boolean` | `true` | Show the row of step markers |
| `previewSize` | `number` | fits screen | Width of the oval in points |
| `previewAspect` | `number` | `1.3` | Height / width of the oval |
| `theme` | `Partial<FaceScannerTheme>` | | Colours and fonts |
| `colorScheme` | `'light' \| 'dark' \| 'auto'` | `'auto'` | Follow the system, or force one |
| `strings` | `ScannerStringOverrides` | English | Translate or re-word any text |
| `invertYaw` | `boolean` | `false` | Swap left and right (see [Troubleshooting](#troubleshooting)) |
| `performanceMode` | `'accurate' \| 'fast'` | `'accurate'` | ML Kit detection mode |
| `shutterSound` | `boolean` | `false` | Play the system shutter sound |
| `cameraProps` | `Partial<CameraProps>` | | Extra props for the underlying VisionCamera. `isMirrored`, `resizeMode`, `pixelFormat` and `frameProcessor` are ignored: the scanner depends on them |
| `onDiscardPhoto` | `(photo) => void` | | Photos taken in a run that was thrown away. Delete the files here if you want them gone at once |
| `style` | `ViewStyle` | | Style of the root view |

Numbers in `thresholds` and `timing` are validated when the scanner starts. A value that is missing keeps its default; a value that is not a usable number throws, naming the field, so a typo can never quietly switch a check off.

## Guidance the user sees

The scanner tells the user exactly what is wrong instead of silently waiting:

| Situation | Message |
| --- | --- |
| No face found | Place your face in the oval |
| Face off-centre | Move your face into the oval |
| Too far away | Move closer to the camera |
| Too close | Move away from the camera |
| Too dark | It is too dark. Move somewhere brighter |
| Washed out | Too much light. Move away from bright light |
| Someone else in view | Make sure only your face is in view |
| Head turned before starting | Look straight at the camera |
| Turned the wrong way | Turn the other way |
| Already smiling when asked to smile | Relax your face, then smile |

Guidance is also announced to screen readers.

## Translate and restyle

```tsx
<FaceScanner
  strings={{
    actions: { blink: 'Cligne des yeux', smile: 'Souris' },
    guidance: { move_closer: 'Rapproche-toi de la caméra' },
    retry: 'Réessayer',
  }}
  theme={{ accent: '#7C3AED', background: '#0B0B0F', text: '#FFFFFF', fontFamily: 'Outfit' }}
  colorScheme="dark"
/>
```

Anything you leave out keeps its default. `defaultStrings` is exported if you want the full list to translate.

## Build your own UI

The component is a thin layer over an engine you can drive yourself. `useScanSession` gives you the state and a `feed` function; you supply the camera and the layout.

```tsx
import {
  type FaceObservation,
  defaultYawSign,
  detectionOptions,
  fromMLKitFace,
  guidanceText,
  useScanSession,
} from '@fegig-tech/facescanner-react-native';

const options = useMemo(() => detectionOptions(), []); // must keep its identity between renders

const { snapshot, phase, feed, restart } = useScanSession({
  config: { mode: 'liveness', previewAspect: 1.3 }, // height / width of the frame you draw
  capture: async () => {
    const photo = await cameraRef.current.takePhoto();
    return { path: photo.path, uri: `file://${photo.path}`, width: photo.width, height: photo.height };
  },
  onComplete: (result) => console.log(result),
});

// `feed` is stable, so this callback is too
const onFaces = useCallback((faces: Face[], frame: Frame) => {
  const observations: FaceObservation[] = [];
  for (const face of faces) {
    const observation = fromMLKitFace(face, {
      yawSign: defaultYawSign(Platform.OS),
      frameWidth: frame.width,
      frameHeight: frame.height,
    });
    if (observation) observations.push(observation);
  }
  // upright frame height / width, so the engine knows what your frame shows
  feed(observations, Math.max(frame.width, frame.height) / Math.min(frame.width, frame.height));
}, [feed]);

<Camera faceDetectionOptions={options} faceDetectionCallback={onFaces} isMirrored resizeMode="cover" /* … */ />
<Text>{guidanceText(snapshot)}</Text>
```

`detectionOptions()` matters: it turns on the detector's `autoMode`, which is what makes face positions comparable across devices. `LivenessEngine` itself is plain TypeScript with no React or React Native imports, so the same logic runs in tests and on a server.

## Security: what this does and does not do

Be clear with yourself and your users about what an on-device check can promise.

**What it does**

- Asks for actions in a **random order** each session, so a recording made in advance does not match, and always includes an **expression**, which a printed photo cannot perform. Letting an expression time out never swaps it for a head movement.
- Detects each action as a **change over time**: a blink is open, closed, open; a smile needs a neutral face first; a turn has to start from the centre. A still photo that happens to match one frame passes nothing.
- Requires **one continuous face**. If the face leaves the frame, is replaced, or the camera goes quiet, the session starts again and earlier photos are thrown away.
- Blocks the flow while a **second person** is in view.
- Gives you a `verify` hook and a `sessionId` so your **server makes the decision**.

**What it does not do**

- It is **not certified** presentation attack detection. It has not been tested against ISO/IEC 30107-3 (for example by iBeta) and makes no such claim.
- It cannot stop **injection attacks** (a virtual camera, a modified app, a hooked camera pipeline) or a **live deepfake**. No client-side JavaScript can. Use platform attestation (Play Integrity, App Attest) and a server-side verdict where that matters.
- It does **not match faces**. Comparing the selfie with an enrolled photo or an ID document is your backend's job.

**Biometric data.** Face images are sensitive personal data under GDPR (Article 9), Illinois BIPA, Nigeria's NDPA and similar laws. Get explicit consent before scanning, tell users what you keep and for how long, and delete what you do not need. This SDK stores and sends nothing by itself.

## Compatibility

| | Supported |
| --- | --- |
| React Native | 0.74 and later, including the New Architecture |
| Expo | Development builds and production builds (not Expo Go) |
| React | 19 with face detector 1.9 / 1.10, or 18 with face detector 1.8.x |
| react-native-vision-camera | 4.x |
| react-native-vision-camera-face-detector | 1.8 to 1.10 |
| Platforms | Android API 26 and later (required by the face detector); iOS as supported by your React Native version |

VisionCamera 5 changed its camera and frame-processor APIs; support for it is planned as a separate adapter.

**Status of 0.1.0.** The engine, the session logic and this component are covered by an automated suite of more than 170 tests that drives whole flows with simulated faces, and the package is built against React Native 0.81, VisionCamera 4.7 and face detector 1.9. It has not yet been through a device matrix. Please report what you see on your devices.

## Troubleshooting

**"Turn left" completes when I turn right.** Pass `invertYaw`. Left and right are confirmed on Android with a production app; on iOS they are derived from how VisionCamera and the detector mirror front-camera frames and have not been checked on a device yet. Please open an issue if you needed the switch.

**The photo is never taken ("We could not take your photo").** You are on React 18 with face detector 1.9 or later, which hands the camera `ref` over in a way only React 19 supports. Use face detector 1.8.x, or move to React 19.

**Black preview on Android.** Check that no other screen is still holding the camera. Pass `active={isFocused}` from `useIsFocused()` so the scanner releases it when the screen is not focused.

**"Regular javascript function cannot be shared".** The worklets Babel plugin is missing or the Metro cache is stale. Add `react-native-worklets-core/plugin` and restart with `--clear`.

**Android build fails with "minSdkVersion 24 cannot be smaller than version 26".** The face detector needs Android API 26. See [Install](#install).

**The light check is in the way.** It only holds the flow for six seconds before carrying on. To change that, pass `lightCheck={false}`, `timing={{ lightPatienceMs: 2000 }}` or `thresholds={{ minBrightness: 0.12 }}`.

## FAQ

**How do I add liveness detection to a React Native app?**
Install this package with VisionCamera and the face detector, then render `<FaceScanner mode="liveness" onComplete={…} />`. See [Quick start](#quick-start).

**Does it work with Expo?**
Yes, in a development build or a production build. Not in Expo Go.

**Is it free? Do I need an API key?**
It is MIT licensed, runs on the device and needs no key or account.

**Does it work offline?**
Yes. The scan needs no network. Your own `verify` call does, if you use one.

**Can it replace AWS Rekognition Face Liveness, FaceTec or iProov?**
It covers the capture flow and an active liveness check. Those services add certified spoof detection and server-side analysis. Many teams start here and add a server-side service for high-risk steps through `verify`.

**Can it recognise who the person is?**
No. It produces a liveness-checked selfie. Matching it against an enrolled photo is done by your backend.

**What about users who cannot perform an action?**
In `authenticate` and `liveness` modes an action that times out is replaced by another of the same kind, so someone whose smile is not picked up is asked to blink instead. Some people can do neither; give them another way to verify (the scanner reports `timeout` through `onFailure`).

## Licence

MIT © Fegig Tech
