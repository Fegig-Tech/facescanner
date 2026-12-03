/**
 * @fegig-tech/facescanner-react-native
 *
 * Requires react-native-vision-camera (v5, with react-native-nitro-modules and
 * react-native-nitro-image) and react-native-vision-camera-face-detector (v2) in
 * the host app. No worklets library or Babel plugin is needed.
 */
export { FaceScanner } from './FaceScanner';
export type { FaceScanResult, FaceScannerProps, NativePhoto } from './FaceScanner';
export { ProgressRing } from './ProgressRing';
export type { ProgressRingProps } from './ProgressRing';
export { DirectionHint, FaceCoach, hintDirection, useCoach, useReducedMotion } from './motion';
export type { CoachValues, DirectionHintProps, FaceCoachProps } from './motion';
export { darkTheme, lightTheme, resolveTheme } from './theme';
export type { FaceScannerTheme } from './theme';
export { defaultYawSign, detectionOptions, fromMLKitFace, viewProjection } from './mlkit';
export type { Box, MLKitAdapterOptions, MLKitFace } from './mlkit';
export { useScanSession } from '../react/useScanSession';
export type { ScanSessionHandle, UseScanSessionOptions } from '../react/useScanSession';

// The core, so one import is enough in a React Native app.
export * from '../core';
