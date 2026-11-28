/**
 * @fegig-tech/facescanner-react-native
 *
 * Requires react-native-vision-camera (v4), react-native-vision-camera-face-detector
 * (v1.8+) and react-native-worklets-core in the host app.
 */
export { FaceScanner } from './FaceScanner';
export type { FaceScanResult, FaceScannerProps, NativePhoto } from './FaceScanner';
export { ProgressRing } from './ProgressRing';
export type { ProgressRingProps } from './ProgressRing';
export { darkTheme, lightTheme, resolveTheme } from './theme';
export type { FaceScannerTheme } from './theme';
export { defaultYawSign, detectionOptions, fromMLKitFace } from './mlkit';
export type { MLKitAdapterOptions, MLKitFace } from './mlkit';
export { useScanSession } from '../react/useScanSession';
export type { ScanSessionHandle, UseScanSessionOptions } from '../react/useScanSession';

// The core, so one import is enough in a React Native app.
export * from '../core';
