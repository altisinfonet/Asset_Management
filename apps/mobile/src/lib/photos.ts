import * as Crypto from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import type { PhotoUpload } from './custody-api';
import { fileSize, keepPhoto } from './outbox-files';

/**
 * Photos of a custody action (M3-FLOW-02, design system M7; ED-47). A picture from the camera
 * (expo-camera's `takePictureAsync`) or the gallery (expo-image-picker) is downscaled on the phone to at
 * most {@link LONGEST_SIDE} px on its longer side and re-encoded as JPEG at {@link QUALITY} (about
 * 2 MP, typically 200-500 KB instead of several MB; the re-encode also drops the camera's EXIF data,
 * GPS included), then kept in the queue's photo folder so it survives a restart until it is sent.
 */
export const LONGEST_SIDE = 1600;
export const QUALITY = 0.8;

export interface Picture {
  uri: string;
  width: number;
  height: number;
}

/** The resize that brings the longer side down to {@link LONGEST_SIDE}; null when it is small enough. */
export function resizeFor(
  width: number,
  height: number,
): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= LONGEST_SIDE) return null;
  return width >= height ? { width: LONGEST_SIDE } : { height: LONGEST_SIDE };
}

/** Downscale, re-encode and keep: the photo as the upload needs it. */
export async function preparePhoto(
  picture: Picture,
): Promise<PhotoUpload & { width: number; height: number }> {
  const context = ImageManipulator.manipulate(picture.uri);
  const resize = resizeFor(picture.width, picture.height);
  if (resize) context.resize(resize);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: QUALITY, format: SaveFormat.JPEG });
  const id = Crypto.randomUUID();
  const uri = keepPhoto(saved.uri, `${id}.jpg`);
  return {
    uri,
    size: fileSize(uri),
    filename: `photo-${id.slice(0, 8)}.jpg`,
    contentType: 'image/jpeg',
    createKey: Crypto.randomUUID(),
    width: saved.width,
    height: saved.height,
  };
}

/**
 * A picture from the phone's gallery, or null when the person cancelled. The system photo picker
 * (Android 13+, iOS 14+) needs no library permission: the person chooses one picture and only that
 * one is shared with the app.
 */
export async function pickFromGallery(): Promise<Picture | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
    allowsMultipleSelection: false,
  });
  const asset = result.canceled ? null : result.assets[0];
  return asset ? { uri: asset.uri, width: asset.width, height: asset.height } : null;
}
