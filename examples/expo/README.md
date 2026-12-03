# FaceScanner Expo example

A small app with the three flows (enroll, authenticate, liveness) and a result screen that shows the photos and the session facts.

It needs a development build, because the camera and ML Kit are native code. It does not run in Expo Go.

```sh
# from the repository root: build the package this example links to
npm install
npm run build

cd examples/expo
npm install
npx expo prebuild
npx expo run:android      # or: npx expo run:ios
```

The app depends on the package in this repository (`file:../../packages/react-native`), and `metro.config.js` is set up for that link. In your own app, install `@fegig-tech/facescanner-react-native` from npm and you need no Metro changes.

If Metro cannot resolve the linked package on your machine, install a packed copy instead:

```sh
cd ../../packages/react-native && npm pack
cd ../../examples/expo && npm install ../../packages/react-native/fegig-tech-facescanner-react-native-1.0.0.tgz
```

The files that matter:

- `App.tsx`: the whole example.
- `app.json`: the camera permission text (`NSCameraUsageDescription` on iOS), the `android.permission.CAMERA` permission, and the iOS deployment target of 15.5 that the face detector's ML Kit dependency needs (set with `expo-build-properties`). The camera itself needs no config plugin.
- `package.json`: the libraries the scanner needs next to the package: `react-native-vision-camera` (v5), `react-native-vision-camera-face-detector` (2.x), `react-native-nitro-modules` and `react-native-nitro-image`. There are no worklets or Babel plugin dependencies.
- `babel.config.js`: just `babel-preset-expo`. Face detection runs natively, so the scanner needs nothing added here.
- `metro.config.js`: only needed because this example links to the package inside the repository.

Android works with the default Expo minimum SDK. The iOS build has not been run by us: no Mac was available.
