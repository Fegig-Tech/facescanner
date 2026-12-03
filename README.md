# react-native-liveness and liveness-web: face liveness detection, face enrollment and face authentication for React Native and the web

[![CI](https://github.com/Fegig-Tech/facescanner/actions/workflows/ci.yml/badge.svg)](https://github.com/Fegig-Tech/facescanner/actions/workflows/ci.yml)
[![react-native](https://img.shields.io/npm/v/react-native-liveness.svg?label=react-native)](https://www.npmjs.com/package/react-native-liveness)
[![web](https://img.shields.io/npm/v/liveness-web.svg?label=web)](https://www.npmjs.com/package/liveness-web)
[![license](https://img.shields.io/badge/license-MIT-green.svg)](./LICENSE)

**react-native-liveness** and **liveness-web** add a **liveness check**, a guided **face enrollment** and a quick **face authentication** scan to your app. They are lightweight and open source, and they run on the device: no account, no API key and no per-check fee.

It is made for fintech, KYC onboarding, account recovery and any product that needs to know a real person is in front of the camera, on **React Native / Expo (iOS and Android)** and in the **browser**.

<p align="center">
  <img src="./docs/media/liveness-demo.gif" width="300" alt="A liveness check from start to finish: the scanner asks the person to move closer, turn their head to the left, smile and blink, then takes a photo and shows a tick" />
</p>
<p align="center"><sub>A whole liveness check, recorded from the <a href="#try-it">web example</a>. The face is the example's drawn stand-in for a person, so no camera or real face is involved.</sub></p>

## Pick your package

| You are building | Install | Docs |
| --- | --- | --- |
| A React Native or Expo app | `npm install react-native-liveness` | [packages/react-native](./packages/react-native/README.md) |
| A website or web app | `npm install liveness-web` | [packages/web](./packages/web/README.md) |

They are two separate packages on purpose, so a mobile app can never pull in the web scanner or the other way round. Both contain the same scan engine, so they behave the same.

```tsx
// React Native
import { FaceScanner } from 'react-native-liveness';

<FaceScanner mode="enroll" onComplete={(result) => upload(result.photos)} onCancel={goBack} />;
```

```ts
// Web
import { mountFaceScanner } from 'liveness-web';

mountFaceScanner(document.getElementById('scan')!, {
  mode: 'authenticate',
  onComplete: (result) => upload(result.selfie!.blob),
});
```

## What it does

**Three flows**

| Mode | For | What the user does |
| --- | --- | --- |
| `enroll` | Registering a face | Turns left, turns right, raises their head, blinks and smiles, then looks straight ahead. You get a photo per direction and a frontal photo. |
| `authenticate` | Confirming it is the same person later | A blink or a smile, picked at random, and a frontal photo. A few seconds. |
| `liveness` | Proving a real person is present | Three random actions and a frontal photo. |

**Guidance that tells the user what is wrong**

A head-shaped oval to frame the face, and plain instructions: move closer to the camera, move away from the camera, move into the oval, it is too dark, too much light, only one face please, look straight, turn the other way. The light warning is a firm nudge, not a lock: after a few seconds it lets the user continue. A progress ring and step markers show how far along they are, and instructions are announced to screen readers.

<p align="center">
  <img src="./docs/media/scan-steps.png" width="900" alt="Four moments of a scan: move closer to the camera, turn your head to the left, smile, all done" />
</p>
<p align="center"><sub>The same scan in the light theme. The scanner follows the system's light or dark setting unless you give it your own colours.</sub></p>

**Checks that make it harder to fool**

- Actions are asked in a **random order** every session, and always include an **expression** (blink or smile), which a printed photo cannot perform. Waiting an expression out never turns it into a head movement.
- Each action is detected as a **change over time**, not a single matching frame. A blink is open, closed, open. A smile needs a neutral face first. A turn has to start from the centre. A still image passes nothing.
- **One continuous face** from the first action to the last photo. If the face leaves, is swapped, or the camera goes quiet, the session starts over and earlier photos are discarded.
- A **second person** in view blocks the flow.
- A `verify` hook and a `sessionId` let **your server make the final decision**.

**Light on your app**

A small amount of JavaScript per package and no native code of its own. The React Native scanner uses only the camera stack you install (VisionCamera 5 and ML Kit through the face detector): no worklets, Skia, SVG, Reanimated or styling library, and no Babel changes. On the web, MediaPipe is downloaded only when the scanner opens.

**Expressive on both platforms**

The progress ring follows the head while an action is carried out. A small line-drawn coach face under the oval mirrors the user (head, blinks, smiles) and points the way for turn, look and nod actions. Passed steps, photos and success are marked with a pulse, ripple, shutter flash and tick. On React Native it is plain views and React Native's built-in Animated, on the web plain CSS: no animation library either way. Decorative motion is left out when the system "reduce motion" setting is on.

## How it works

```
camera frame ──▶ face detector ──▶ adapter ──▶ engine ──▶ guidance + progress ──▶ your UI
                 (ML Kit on mobile,  (normalises     (state machine:
                  MediaPipe on web)   every platform  framing, actions,      photos + session facts
                                      to one format)  continuity, lighting)  ──▶ onComplete / verify
```

The engine is plain TypeScript with no platform imports. It is driven by timestamps, holds no timers, and is the same code in both packages, which is why every path can be tested deterministically.

## Security: what this does and does not do

An on-device check improves your user experience and stops casual attempts. Be clear about its limits.

- It is **not certified** presentation attack detection. It has not been tested against ISO/IEC 30107-3 (for example by iBeta) and makes no such claim.
- It cannot stop **injection attacks** (a virtual camera, a modified app or page) or a **live deepfake**. Nothing that runs only on the client can.
- It does **not match faces**. Comparing a selfie with an enrolled photo or an ID document is your backend's job.

For anything that matters (opening an account, moving money) use it like this:

1. Your server issues a short-lived, single-use session id, and optionally the action sequence.
2. The device runs the scan with that `sessionId`.
3. `verify` sends the selfie and the session facts to your server.
4. Your server checks the session, runs its own face match (and a certified liveness service if you need one), and answers.

Face images are sensitive personal data under GDPR (Article 9), Illinois BIPA, Nigeria's NDPA and similar laws. Get explicit consent before scanning, and delete what you do not need. The SDK stores and sends nothing by itself.

## Try it

**In your browser, in one command**

```sh
git clone https://github.com/Fegig-Tech/facescanner.git
cd facescanner
npm install
npm run example:web        # then open http://localhost:5173
```

Tick "Simulate a person" to watch a whole flow without a camera: a drawn face steps into view, comes closer and does what the scanner asks. The recording at the top of this page is that run.

**On a phone**

[`examples/expo`](./examples/expo) is a small Expo app with the three flows and a result screen.

## Status

Version 1.0.0 is the first release.

| | State |
| --- | --- |
| Engine, session logic, both scanners | Covered by more than 220 automated tests that drive whole flows with simulated faces |
| Web scanner | Run end to end in desktop Chrome, including MediaPipe on a real photograph. Left/right and up/down were checked against real photographs |
| React Native scanner on Android | Built and run on a physical Android phone (OnePlus, Android 16) with VisionCamera 5 on React Native 0.81 / Expo SDK 54 (New Architecture). Faces are detected at about 17 frames per second, a whole liveness flow completed, the photo is saved and displays upright, and left/right matched the instructions |
| React Native scanner on iOS | Not run on a device by us. Left/right follows from the libraries' source code |

Not yet through a device matrix. The things worth trying first on your hardware are which way "left" is on **iOS** (there is an `invertYaw` switch in case it is reversed) and the React Native **light check**, whose level comes from the camera's exposure read-out where the camera reports it and otherwise from a tiny snapshot of the preview (switch: `lightCheck`; it can never block for more than a few seconds).

The code was reviewed independently before release, and every defect found has a regression test.

## Roadmap

- Device and browser test matrix.
- A screen-colour illumination challenge, checked on the server.
- A server-side helper for validating sessions, and an optional on-device face-match add-on.
- A React component for the web package, and more languages out of the box.

## Development

```
src/core     the engine, shared by both packages (no platform imports)
src/react    shared React binding
src/native   React Native scanner  ──▶ packages/react-native
src/web      browser scanner       ──▶ packages/web
test         node:test suites
examples     browser example and Expo app
```

```sh
npm install
npm run typecheck
npm test            # builds both packages, then runs every suite
npm run size        # how much code each package adds to an app
```

`npm run build` compiles the source once and assembles `packages/*/dist`. The engine is compiled into each package rather than published separately, so an app installs exactly one package.

**Releasing.** Bump `version` in the root and both package manifests and `SDK_VERSION` in `src/core/version.ts` (a test keeps them equal), add a section to `CHANGELOG.md`, then push a `v<version>` tag. The release workflow verifies both packages and stages them on npm through trusted publishing (no token is stored anywhere). Nothing is published until a maintainer approves each staged package with two-factor authentication on npmjs.com, under Staged Packages. A version that is already on npm is skipped.

## FAQ

**How do I add liveness detection to a React Native app?**
Install `react-native-liveness` with VisionCamera 5 and the face detector, then render `<FaceScanner mode="liveness" onComplete={…} />`. See the [React Native guide](./packages/react-native/README.md).

**Does it work with Expo?**
Yes, in development and production builds. Not in Expo Go, because the camera and ML Kit are native code.

**Is there a JavaScript face liveness check for the browser?**
Yes: `liveness-web`, which uses MediaPipe Face Landmarker and works with any framework.

**Is it free?**
Yes. MIT licensed, on-device, no key or account.

**Can it replace AWS Rekognition Face Liveness, FaceTec or iProov?**
It covers the capture flow and an active liveness check. Those services add certified spoof detection and server-side analysis. Many teams start here and call a server-side service through `verify` for high-risk steps.

**Does it recognise who the person is?**
No. It produces a liveness-checked selfie. Matching is done by your backend.

## Licence

MIT © Fegig Tech
