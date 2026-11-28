# FaceScanner Expo example

A small app with the three flows (enroll, authenticate, liveness) and a result screen that shows the photos and the session facts.

It needs a development build, because the camera and ML Kit are native code. It does not run in Expo Go.

```sh
# from the repository root: build the package this example links to
npm install
npm run build

cd examples/expo
npm install
npx expo run:android      # or: npx expo run:ios
```

The app depends on the package in this repository (`file:../../packages/react-native`), and `metro.config.js` is set up for that link. In your own app, install `@fegig-tech/facescanner-react-native` from npm and you need no Metro changes.

If Metro cannot resolve the linked package on your machine, install a packed copy instead:

```sh
cd ../../packages/react-native && npm pack
cd ../../examples/expo && npm install ../../packages/react-native/fegig-tech-facescanner-react-native-0.1.0.tgz
```

The files that matter:

- `App.tsx`: the whole example.
- `app.json`: the VisionCamera config plugin, the camera permission text, and Android `minSdkVersion` 26 (the face detector needs it).
- `babel.config.js`: the worklets plugin that frame processors need.
