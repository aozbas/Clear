import React, { forwardRef, useEffect, useImperativeHandle } from 'react';
import { View, type ViewProps } from 'react-native';

/** A stand-in for expo-camera: no picture, but the same permission flow and shutter. */

type Permission = { granted: boolean; canAskAgain: boolean } | null;

let permission: Permission = { granted: true, canAskAgain: true };
export function setCameraPermission(next: Permission) {
  permission = next;
}
export const requestPermission = jest.fn(async () => permission);
export const getPermission = jest.fn(async () => permission);
export const useCameraPermissions = () => [permission, requestPermission, getPermission];

let failToStart = false;
/** Makes the next camera fail to start, as a real one can. */
export function setCameraFailsToStart(fails: boolean) {
  failToStart = fails;
}

export const takePicture = jest.fn(async () => ({
  uri: 'file:///cache/camera.jpg',
  width: 3024,
  height: 4032,
}));

type Props = Pick<
  ViewProps,
  'accessible' | 'accessibilityElementsHidden' | 'importantForAccessibility'
> & {
  onCameraReady?: () => void;
  onMountError?: (event: { message: string }) => void;
  zoom?: number;
};

export const CameraView = forwardRef(function CameraView(
  { onCameraReady, onMountError, zoom, ...accessibilityProps }: Props,
  ref,
) {
  useImperativeHandle(ref, () => ({ takePictureAsync: takePicture }));
  useEffect(() => {
    if (failToStart) onMountError?.({ message: 'busy' });
    else onCameraReady?.();
    // Runs once per camera, like a real mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <View {...accessibilityProps} testID={`camera-zoom-${zoom}`} />;
});
