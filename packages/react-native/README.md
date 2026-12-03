# React Native Face Liveness Detection, Face Enrollment and Face Authentication

[![npm](https://img.shields.io/npm/v/@fegig-tech/facescanner-react-native.svg)](https://www.npmjs.com/package/@fegig-tech/facescanner-react-native)
[![license](https://img.shields.io/npm/l/@fegig-tech/facescanner-react-native.svg)](./LICENSE)
[![types](https://img.shields.io/badge/types-TypeScript-blue.svg)](https://www.typescriptlang.org/)

**FaceScanner** is a lightweight, open-source face scanning SDK for **React Native and Expo** (iOS and Android). One component gives your app a liveness check, a guided face enrollment and a quick face authentication scan, all running on the device.

It is built for fintech, KYC onboarding, account recovery and any app that needs to know a real person is in front of the camera.

<p align="center">
  <img src="https://raw.githubusercontent.com/Fegig-Tech/facescanner/main/docs/media/liveness-demo.gif" width="300" alt="A liveness check from start to finish: the scanner asks the person to move closer, turn their head to the left, smile and blink, then takes a photo and shows a tick" />
</p>
<p align="center"><sub>A whole liveness check. This recording is of the web scanner, with a drawn stand-in for a person so that no real face is shown. The React Native scanner runs the same flow with the same parts on screen: the oval, the progress ring, the coach face, the guidance text and the step markers.</sub></p>

- **Three flows in one component:** enroll a face from several angles, authenticate with a scan that takes a few seconds, or run a standalone liveness check.
- **Runs on the device.** No account, no API key, no per-check fee. Nothing is uploaded unless you upload it.
- **Small.** A small amount of JavaScript and no native code of its own beyond the camera stack you install. No Skia, SVG, Reanimated, worklets or styling library, and no Babel changes.
- **Guides the user:** head-shaped oval, "move closer", "move away", "too dark", "hold still", a progress ring and step markers.
- **Expressive:** the progress ring follows the head while an action is carried out (it fills as you turn and retreats if you turn back). A small line-drawn "coach" face under the oval mirrors the user (it turns and tilts with their head, blinks when they blink, smiles when they smile, dims when nobody is in view) and shows arrows for turn, look and nod actions. A pulse and ripple mark each passed step, a shutter flash marks each photo, guidance text slides in, a tick shows when the scan succeeds, and a slow breathing ring shows while it waits for a face. All of it is drawn with plain views and React Native's built-in Animated, and it is left out when the system "reduce motion" setting is on.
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
npm install @fegig-tech/facescanner-react-native react-native-vision-camera react-native-vision-camera-face-detector react-native-nitro-modules react-native-nitro-image
```

These are peer dependencies, so your app owns them:

| Library | Version |
| --- | --- |
| `react-native-vision-camera` | 5.0.10 or later (v5) |
| `react-native-vision-camera-face-detector` | 2.x |
| `react-native-nitro-modules` | 0.37.2 or later |
| `react-native-nitro-image` | 0.15 or later |

Face detection runs natively, as one of the camera's outputs, and only hands the detected faces to JavaScript. So you do not need a worklets library, a Babel plugin, Reanimated or Skia, and you do not change `babel.config.js`.

The package needs React 19 and React Native 0.78 or later: VisionCamera 5's `<Camera>` takes its `ref` the React 19 way.

**Expo:** this needs a development build or a production build. It does not run in Expo Go, because the camera and ML Kit are native code. No config plugin is needed. Put the camera permission in `app.json`:

```json
{
  "expo": {
    "ios": {
      "infoPlist": {
        "NSCameraUsageDescription": "$(PRODUCT_NAME) uses the camera to check that it is really you."
      }
    },
    "android": {
      "permissions": ["android.permission.CAMERA"]
    }
  }
}
```

The face detector's ML Kit dependency needs an iOS deployment target of 15.5 or later. Set it with `expo-build-properties` (`npx expo install expo-build-properties`):

```json
{
  "expo": {
    "plugins": [["expo-build-properties", { "ios": { "deploymentTarget": "15.5" } }]]
  }
}
```

Then run `npx expo prebuild`, and `npx expo run:android` or `npx expo run:ios`. The default Expo minimum Android SDK (24) works, so there is nothing to change for Android.

**Bare React Native:**

- iOS: set the platform to 15.5 or later in the `Podfile`, add `NSCameraUsageDescription` to `Info.plist`, then run `pod install`.
- Android: add the `CAMERA` permission to `AndroidManifest.xml`.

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

### Choosing your own poses

Each mode comes with its own poses, so most apps only pass `mode`. When you want a different set, list them in the order you want with `sequence`:

```tsx
<FaceScanner
  mode="enroll"
  sequence={['smile', 'turn_left', 'turn_right', 'look_up', 'look_down']}
  onComplete={save}
/>
```

The scanner asks for exactly those, in that order. The straight-on ("neutral") photo is not listed: it is always taken at the end unless you pass `finalCapture={false}`.

A fixed order suits enrollment. For authentication and liveness checks keep the random order the modes use by default, or have your server choose the sequence for each session: an order that never changes is one somebody can record a video for.

## What you get back

`onComplete` receives the photos and the facts of the session:

```ts
{
  sessionId: 'fs_m3k2x1_0a8f3kd',   // or the id you passed in
  mode: 'enroll',
  photos: [
    { uri: 'file:///…/a.jpg', path: '/…/a.jpg', width: 1080, height: 1440, isMirrored: true, orientation: 'right', kind: 'action', action: 'turn_left', capturedAt: 1764331200000 },
    { uri: 'file:///…/d.jpg', kind: 'final', action: null, /* … */ },
  ],
  selfie: { /* the frontal photo, same object as the last entry above */ },
  steps: [{ action: 'turn_left', durationMs: 1840, timeouts: 0, captured: true }, /* … */],
  durationMs: 17420,
  timeouts: 0,        // actions that ran out of time
  restarts: 0,        // times the flow started over (face lost or changed)
  substitutions: 0,   // actions swapped after a timeout
  brightness: 0.46,   // light level 0..1, or null if it could not be measured. How it is measured depends on the device
  score: 1,           // 1 = no friction at all. Not a spoof probability.
  sdkVersion: '1.0.0',
}
```

Photos are JPEG files in the app's temporary directory. Upload or copy the ones you need.

- `width` and `height` describe the upright picture.
- `orientation` is `'up' | 'left' | 'right' | 'down'` and says how the pixels are stored in the file. Camera photos are usually stored sideways with an EXIF orientation tag; image views and most image libraries apply it for you.
- `isMirrored` is true for the front camera, like the preview, the way a selfie normally is.

Their size and quality are set with `photoResolution` (default 1440 x 1920) and `photoQuality` (default 0.9).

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
| `sequence` | `LivenessAction[]` | | Exactly these actions, in this order. See [Choosing your own poses](#choosing-your-own-poses) |
| `actions` | `LivenessAction[]` | by mode | Actions to draw from at random |
| `actionCount` | `number` | by mode | How many actions to ask for |
| `randomize` | `boolean` | `true` | Shuffle and pick actions per session |
| `sessionId` | `string` | generated | Your own session identifier, echoed in the result |
| `captureActions` | `'none' \| 'poses' \| 'all'` | by mode | Which actions get a photo |
| `finalCapture` | `boolean` | `true` | Take the frontal photo at the end |
| `lightCheck` | `boolean` | `true` | Measure the light and ask for better light when needed. The level comes from the camera's own exposure read-out (ISO and shutter time) when the camera reports it, and otherwise from a tiny (32 px) snapshot of the preview taken about once a second (Android; many Android front cameras do not report exposure). If neither is available the scan runs without the check. After `timing.lightPatienceMs` (6 s) it carries on in the light there is |
| `maxTimeouts` | `number` | `2` | Fail after more than this many actions time out |
| `maxRestarts` | `number` | `3` | Fail after starting over more than this many times |
| `substituteOnTimeout` | `boolean` | by mode | After a timeout, ask for another action of the same kind (a blink for a smile, never a head turn for an expression). Not available with `randomize={false}` |
| `thresholds` | `Partial<Thresholds>` | | Fine-tune detection (face size, angles, brightness…) |
| `timing` | `Partial<Timing>` | | Fine-tune timing (`actionTimeoutMs`, `sessionTimeoutMs`…) |
| `allowRetry` | `boolean` | `true` | Offer "Try again" on the failure screen |
| `showSteps` | `boolean` | `true` | Show the row of step markers |
| `showCoach` | `boolean` | `true` | Show the coach, the small face under the oval that mirrors the user and points the way. Also hidden automatically on screens shorter than 620 points |
| `animations` | `boolean` | `true` | Decorative motion: the pulse and ripple, the shutter flash, text sliding in. Also left out when the system "reduce motion" setting is on. The ring always shows progress |
| `previewSize` | `number` | fits screen | Width of the oval in points |
| `previewAspect` | `number` | `1.3` | Height / width of the oval |
| `theme` | `Partial<FaceScannerTheme>` | | Colours and fonts |
| `colorScheme` | `'light' \| 'dark' \| 'auto'` | `'auto'` | Follow the system, or force one |
| `strings` | `ScannerStringOverrides` | English | Translate or re-word any text |
| `invertYaw` | `boolean` | `false` | Swap left and right (see [Troubleshooting](#troubleshooting)) |
| `performanceMode` | `'accurate' \| 'fast'` | `'accurate'` | ML Kit detection mode |
| `shutterSound` | `boolean` | `false` | Play the system shutter sound |
| `photoResolution` | `{ width, height }` | 1440 x 1920 | Size the photos aim for, in pixels |
| `photoQuality` | `number` | `0.9` | JPEG quality, 0 to 1 |
| `cameraProps` | `Partial<CameraViewProps>` | | Extra props for the underlying VisionCamera v5 `<Camera>`, for example `constraints`. The ones the scanner sets itself are ignored: `device`, `outputs`, `mirrorMode`, `resizeMode`, `isActive`, `ref`, `style` and `onError` (use the scanner's `onError`). Only ask for features the front camera has: one it lacks is reported as a camera error |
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
import { useMemo, useRef } from 'react';
import { Platform, Text } from 'react-native';
import { Camera, type CameraRef, usePhotoOutput } from 'react-native-vision-camera';
import { createFaceDetectorOutput } from 'react-native-vision-camera-face-detector';
import {
  type FaceObservation,
  defaultYawSign,
  detectionOptions,
  fromMLKitFace,
  guidanceText,
  useScanSession,
  viewProjection,
} from '@fegig-tech/facescanner-react-native';

const cameraRef = useRef<CameraRef>(null);
const photoOutput = usePhotoOutput({ containerFormat: 'jpeg' });
const viewWidth = 260; // size of the camera view on screen, in points
const viewHeight = 338;

const { snapshot, phase, feed, restart } = useScanSession({
  config: { mode: 'liveness', previewAspect: viewHeight / viewWidth },
  capture: async () => {
    const photo = await photoOutput.capturePhotoToFile({ flashMode: 'off', enableShutterSound: false }, {});
    return { path: photo.filePath, uri: `file://${photo.filePath}`, width: photo.width, height: photo.height };
  },
  onComplete: (result) => console.log(result),
});

// Create the face output once: making it again restarts the camera.
const faceOutput = useMemo(
  () =>
    createFaceDetectorOutput({
      ...detectionOptions(),
      onFacesDetected: (faces) => {
        const camera = cameraRef.current;
        if (!camera) return;
        const project = viewProjection((p) => camera.convertCameraPointToViewPoint(p), viewWidth, viewHeight);
        const observations: FaceObservation[] = [];
        for (const face of faces) {
          const observation = fromMLKitFace(face, { yawSign: defaultYawSign(Platform.OS), project });
          if (observation) observations.push(observation);
        }
        feed(observations, viewHeight / viewWidth); // `feed` is stable
      },
      onError: (error) => console.warn(error),
    }),
  [feed],
);

<Camera
  ref={cameraRef}
  device="front"
  isActive
  outputs={[photoOutput, faceOutput]}
  mirrorMode="auto"
  resizeMode="cover"
  style={{ width: viewWidth, height: viewHeight }}
/>
<Text>{guidanceText(snapshot)}</Text>
```

`detectionOptions()` matters: it turns on the detector's `autoMode`, which reports positions in the camera's own coordinates, and `viewProjection` then maps them onto the view you draw, so face positions are comparable across devices. `LivenessEngine` itself is plain TypeScript with no React or React Native imports, so the same logic runs in tests and on a server.

For a custom UI, `engine.getLive()` returns a `LiveReading` on every frame without triggering a render: the face position relative to the oval, the head angles, eyes and smile, and `actionProgress` (0..1, how far the user has got with the current action). The package also exports the pieces the built-in screen uses: `FaceCoach`, `DirectionHint`, `useCoach`, `hintDirection`, `useReducedMotion` and `ProgressRing` (which accepts an `animated` value).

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
| React | 19 and later (VisionCamera 5's `<Camera>` takes its `ref` the React 19 way) |
| React Native | 0.78 and later. Verified on 0.81 / Expo SDK 54 with the New Architecture |
| Expo | Development builds and production builds (not Expo Go). No config plugin needed |
| react-native-vision-camera | 5.0.10 or later (v5) |
| react-native-vision-camera-face-detector | 2.x |
| react-native-nitro-modules | 0.37.2 or later |
| react-native-nitro-image | 0.15 or later |
| Android | The default Expo minimum SDK (24) works |
| iOS | Deployment target 15.5 or later (the face detector's ML Kit dependency) |

The package targets VisionCamera 5, the maintained line. VisionCamera 4 is not supported.

**Status of 1.0.0.** The engine, the session logic and this component are covered by an automated suite of more than 220 tests that drives whole flows with simulated faces.

On a physical Android phone (OnePlus, Android 16) the example app was built and run on this stack: the camera starts, faces are detected at about 17 frames per second, a whole liveness flow (smile, turn right, turn left, final photo) completed, the photo is saved and displays upright, and left and right matched the instructions.

iOS has not been run on a device by us. Left and right on iOS follow from the libraries' source code, and `invertYaw` exists in case it is reversed there. It has not been through a device matrix. Please report what you see on your devices.

## Troubleshooting

**"Turn left" completes when I turn right.** Pass `invertYaw`. Left and right matched the instructions on the Android phone we ran it on. On iOS they follow from the libraries' source code and have not been checked on a device. Please open an issue if you needed the switch.

**Black preview on Android.** Check that no other screen is still holding the camera. Pass `active={isFocused}` from `useIsFocused()` so the scanner releases it when the screen is not focused.

**The iOS build fails because of the deployment target.** The face detector's ML Kit dependency needs iOS 15.5 or later. See [Install](#install).

**The light check is in the way.** It only holds the flow for six seconds before carrying on. To change that, pass `lightCheck={false}`, `timing={{ lightPatienceMs: 2000 }}` or `thresholds={{ minBrightness: 0.12 }}`.

## FAQ

**How do I add liveness detection to a React Native app?**
Install this package with VisionCamera 5 and the face detector, then render `<FaceScanner mode="liveness" onComplete={…} />`. See [Quick start](#quick-start).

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
