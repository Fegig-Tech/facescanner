# Face Liveness Detection, Face Enrollment and Face Authentication for the Web

[![npm](https://img.shields.io/npm/v/@fegig-tech/facescanner-web.svg)](https://www.npmjs.com/package/@fegig-tech/facescanner-web)
[![license](https://img.shields.io/npm/l/@fegig-tech/facescanner-web.svg)](./LICENSE)
[![types](https://img.shields.io/badge/types-TypeScript-blue.svg)](https://www.typescriptlang.org/)

**FaceScanner** is a lightweight, open-source face scanning SDK for the **browser**. One function call gives your site a webcam liveness check, a guided face enrollment and a quick face authentication scan, all running on the visitor's device with MediaPipe.

It is built for fintech, KYC onboarding, account recovery and any web app that needs to know a real person is in front of the camera.

<p align="center">
  <img src="https://raw.githubusercontent.com/Fegig-Tech/facescanner/main/docs/media/liveness-demo.gif" width="300" alt="A liveness check from start to finish: the scanner asks the person to move closer, turn their head to the left, smile and blink, then takes a photo and shows a tick" />
</p>
<p align="center"><sub>A whole liveness check, recorded from the <a href="https://github.com/Fegig-Tech/facescanner#try-it">example in the repository</a>. The face is the example's drawn stand-in for a person, so no camera or real face is involved.</sub></p>

- **Three flows:** enroll a face from several angles, authenticate with a scan that takes a few seconds, or run a standalone liveness check.
- **Framework-free.** Plain JavaScript or TypeScript; works inside React, Vue, Svelte, Angular and Next.js.
- **Runs in the browser.** No account, no API key, no per-check fee. Nothing is uploaded unless you upload it.
- **Small.** About 17 kB gzipped of its own code. MediaPipe (the face model) is loaded only when the scanner opens.
- **Guides the user:** head-shaped oval, "move closer", "move away", "too dark", "hold still", a progress ring and step markers.
- **Feels alive:** the ring fills as the head turns and retreats if it turns back, a small line-drawn face copies the user (turns, blinks, smiles) and arrows point the way, with a ripple when a step passes and a flash when a photo is taken. Plain CSS, no animation library.
- **Harder to fool than a simple gesture check:** random action order, actions detected as changes over time, one-person continuity, and a hook to verify on your server.

> Building a mobile app? Use [`@fegig-tech/facescanner-react-native`](https://www.npmjs.com/package/@fegig-tech/facescanner-react-native). The two packages are separate so they cannot be mixed up.

## Install

```sh
npm install @fegig-tech/facescanner-web @mediapipe/tasks-vision
```

## Quick start

```html
<div id="scan" style="height: 600px"></div>
```

```ts
import { mountFaceScanner } from '@fegig-tech/facescanner-web';

const scanner = mountFaceScanner(document.getElementById('scan')!, {
  mode: 'liveness',
  onComplete: (result) => {
    // result.selfie.blob is a JPEG; result.selfie.url can go straight into <img src>
    upload(result.selfie!.blob);
  },
  onCancel: () => scanner.destroy(),
});
```

The scanner asks for the camera, and handles blocked access, a missing or unplugged camera, failures and retries on its own. It releases the camera as soon as a scan succeeds, and only runs the face model while a scan is in progress. Call `scanner.destroy()` when you remove it from the page.

The page must be served over **https** (or `localhost`): browsers only give camera access to secure pages.

### In React

```tsx
import { useEffect, useRef } from 'react';
import { mountFaceScanner } from '@fegig-tech/facescanner-web';

export function Liveness({ onDone }: { onDone: (selfie: Blob) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scanner = mountFaceScanner(host.current!, {
      mode: 'liveness',
      onComplete: (result) => onDone(result.selfie!.blob),
    });
    return () => scanner.destroy();
  }, [onDone]);
  return <div ref={host} style={{ height: 600 }} />;
}
```

In Next.js, render it from a client component (`'use client'`). Importing the package on the server is safe; only `mountFaceScanner` touches the page.

## The three flows

| `mode` | What the user does | Photos you get |
| --- | --- | --- |
| `enroll` | Turns left, turns right, raises their head, blinks and smiles, in a random order, then looks straight ahead | One per direction (left, right, up) and a frontal photo |
| `authenticate` | Blinks or smiles (picked at random), then looks straight ahead. The shortest flow: a few seconds | A frontal photo |
| `liveness` | Three random actions, then looks straight ahead | A frontal photo |

Every preset can be changed with `actions`, `actionCount` and `captureActions`. Available actions: `blink`, `smile`, `turn_left`, `turn_right`, `look_up`, `look_down`, `nod`. With two or more actions the scanner always mixes an expression (blink, smile) with a head movement; expressions are the ones a printed photo cannot do.

### Choosing your own poses

Each mode comes with its own poses, so most pages only pass `mode`. When you want a different set, list them in the order you want with `sequence`:

```ts
mountFaceScanner(container, {
  mode: 'enroll',
  sequence: ['smile', 'turn_left', 'turn_right', 'look_up', 'look_down'],
  onComplete: save,
});
```

The scanner asks for exactly those, in that order. The straight-on ("neutral") photo is not listed: it is always taken at the end unless you pass `finalCapture: false`.

A fixed order suits enrollment. For authentication and liveness checks keep the random order the modes use by default, or have your server choose the sequence for each session: an order that never changes is one somebody can record a video for.

## What you get back

```ts
{
  sessionId: 'fs_m3k2x1_0a8f3kd',   // or the id you passed in
  mode: 'authenticate',
  photos: [{ blob, url, width: 1280, height: 720, kind: 'final', action: null, capturedAt: 1764331200000 }],
  selfie: { /* the frontal photo */ },
  steps: [{ action: 'blink', durationMs: 960, timeouts: 0, captured: false }],
  durationMs: 2810,
  timeouts: 0, restarts: 0, substitutions: 0,
  brightness: 0.41,   // brightness of the face 0..1, or null if it could not be measured
  score: 1,           // 1 = no friction at all. Not a spoof probability.
  sdkVersion: '1.0.0',
}
```

Photos are the true camera image (the on-screen preview is mirrored, the photo is not). Each `url` is an object URL: call `URL.revokeObjectURL(photo.url)` when you no longer show it. The scanner never revokes photos it has handed to you.

## Verifying on your server

For anything that matters, let your backend decide. A browser is fully under the visitor's control: the page can be edited and the camera feed replaced.

```ts
mountFaceScanner(host, {
  mode: 'authenticate',
  sessionId: session.id,          // issued by your server, single use, short lived
  actions: session.actions,       // optional: the sequence your server chose
  randomize: false,               // run it exactly as given; it is never changed in the browser
  verify: async (result) => {
    const body = new FormData();
    body.append('sessionId', result.sessionId);
    body.append('facts', JSON.stringify({ steps: result.steps, durationMs: result.durationMs }));
    body.append('selfie', result.selfie!.blob, 'selfie.jpg');
    const response = await fetch('/api/face/verify', { method: 'POST', body });
    return (await response.json()).match === true;
  },
  onComplete: () => location.assign('/home'),
});
```

While `verify` runs the scanner shows a "Checking" state. Resolve `true` to accept; `false` or a thrown error shows the failure screen with **Try again**.

## Options

| Option | Default | Purpose |
| --- | --- | --- |
| `mode` | `'liveness'` | `'enroll'`, `'authenticate'` or `'liveness'` |
| `onComplete(result)` | | The scan (and `verify`, if given) succeeded |
| `onFailure(failure)` | | The attempt ended without success |
| `onCancel()` | | Shows a close button |
| `onEvent(event)` | | Every engine event, for analytics |
| `onError(error)` | | Camera, detector or model-loading errors |
| `verify(result)` | | Accept or reject the finished scan |
| `sequence` | | Exactly these actions, in this order. See [Choosing your own poses](#choosing-your-own-poses) |
| `actions`, `actionCount`, `randomize` | by mode | Which actions to draw from, how many, and whether to shuffle |
| `sessionId` | generated | Your own session identifier, echoed in the result |
| `captureActions` | by mode | `'none'`, `'poses'` or `'all'` |
| `finalCapture` | `true` | Take the frontal photo at the end |
| `lightCheck` | `true` | Measure the brightness of the face and ask for better light. After `timing.lightPatienceMs` (6 s) it carries on in the light there is |
| `thresholds`, `timing` | | Fine-tune detection and timing |
| `allowRetry`, `showSteps` | `true` | Failure-screen retry button; step markers |
| `showCoach` | `true` | The coach: a small line-drawn face under the oval that copies the user's head, blinks and smiles with them, and shows arrows for the way to turn |
| `animations` | `true` | Decorative movement (the ring swelling when a step passes, the ripple, the shutter flash, text sliding in). Also left out when the system asks for reduced motion. The ring always shows progress |
| `strings` | English | Translate or re-word any text |
| `theme` | follows light/dark | `background`, `text`, `accent`, `success`, `danger`, `track`, `fontFamily`… |
| `mediapipe` | CDN | `{ wasmPath, modelPath, delegate, blinkGain, smileGain, invertYaw, invertPitch }` |
| `detector` | MediaPipe | Your own face detector (`@mediapipe/tasks-vision` still has to be installed, because bundlers resolve the import) |
| `stream` | | A `MediaStream` you already have |
| `videoConstraints` | front camera, 1280×720 | Extra `getUserMedia` constraints |
| `jpegQuality` | `0.92` | Quality of captured photos |

### Hosting the model yourself

The WASM files have to be the same version as the `@mediapipe/tasks-vision` JavaScript that loads them. By default the scanner loads the WASM for version 1.2.3 (exported as `MEDIAPIPE_VERSION`) from jsDelivr and the face model from Google's storage, which is right if 1.2.3 is what you installed. For production, or with any other MediaPipe version, serve both from your own domain:

```ts
mountFaceScanner(host, {
  mediapipe: {
    wasmPath: '/vendor/mediapipe/wasm',                     // copy of node_modules/@mediapipe/tasks-vision/wasm
    modelPath: '/vendor/mediapipe/face_landmarker.task',
  },
});
```

The first open downloads roughly 8 MB (4 MB of WASM after compression and a 3.8 MB model). Browsers cache both.

## Security: what this does and does not do

**What it does:** random action order; actions detected as changes over time (a blink is open, closed, open; a turn must start from the centre), so a still image passes nothing; one continuous face from the first action to the last photo; a second person in view blocks the flow; a `verify` hook and `sessionId` so your server makes the decision.

**What it does not do:**

- It is **not certified** presentation attack detection. It has not been tested against ISO/IEC 30107-3 and makes no such claim.
- It cannot stop **injection attacks** (a virtual camera, an edited page) or a **live deepfake**. No client-side JavaScript can.
- It does **not match faces**. Comparing the selfie with an enrolled photo is your backend's job.

**Biometric data.** Face images are sensitive personal data under GDPR (Article 9), Illinois BIPA, Nigeria's NDPA and similar laws. Get explicit consent before scanning and delete what you do not need. This SDK stores and sends nothing by itself.

## Browser support and status

Needs `getUserMedia`, WebAssembly and a secure page: current Chrome, Edge, Firefox and Safari. Some in-app browsers (the ones inside social apps) do not allow camera access; ask those users to open the page in their browser.

**Status of 1.0.0.** The shared engine is covered by an automated suite of more than 170 tests. The web scanner has been run end to end in desktop Chrome, including MediaPipe on a real photograph, but not yet with a wide range of cameras, phones and browsers. If "turn left" completes when you turn right on your setup, pass `mediapipe: { invertYaw: true }` and please open an issue.

## Licence

MIT © Fegig Tech. MediaPipe is Apache-2.0 and is not bundled with this package.
