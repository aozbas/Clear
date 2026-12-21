import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

const UPLOAD_LONG_EDGE = 1280;
const PREVIEW_WIDTH = 512;

/** The cache folder History keeps its previews in. Nothing here sweeps or deletes it. */
export const HISTORY_FOLDER = 'history';

/** True for a History preview, and for any path with . or .. or // in it, which could lead there. */
function mayBeHistory(uri: string): boolean {
  const base = Paths.cache.uri.endsWith('/') ? Paths.cache.uri : `${Paths.cache.uri}/`;
  const path = uri.slice(uri.indexOf('://') + 3);
  return (
    uri.startsWith(`${base}${HISTORY_FOLDER}/`) ||
    /(^|\/)(\.|%2e){1,2}(\/|$)/i.test(uri) ||
    path.includes('//')
  );
}

type Rendered = { uri: string; width: number; height: number };

async function renderJpeg(
  uri: string,
  resize: { width?: number; height?: number } | null,
  compress: number,
): Promise<Rendered> {
  const context = ImageManipulator.manipulate(uri);
  try {
    if (resize) context.resize(resize);
    const rendered = await context.renderAsync();
    return await rendered.saveAsync({ format: SaveFormat.JPEG, compress });
  } finally {
    context.release();
  }
}

/**
 * Re-encodes the chosen photo as a JPEG of reasonable size. That also converts HEIC photos, keeps
 * the upload small, and drops the photo's hidden metadata such as its location.
 */
export function prepareForUpload(uri: string, width: number, height: number): Promise<Rendered> {
  const longEdge = Math.max(width, height);
  const resize =
    longEdge > UPLOAD_LONG_EDGE
      ? width >= height
        ? { width: UPLOAD_LONG_EDGE }
        : { height: UPLOAD_LONG_EDGE }
      : null;
  return renderJpeg(uri, resize, 0.9);
}

/** A small, compressed copy for showing on screen and for History. */
export function makePreview(uri: string, width: number): Promise<Rendered> {
  return renderJpeg(uri, width > PREVIEW_WIDTH ? { width: PREVIEW_WIDTH } : null, 0.72);
}

/**
 * Deletes a temporary file, but only if it is in the app's cache and not a History preview.
 * Never touches the photo library.
 */
export function deleteCachedFile(uri: string | null | undefined): void {
  if (!uri || !uri.startsWith(Paths.cache.uri) || mayBeHistory(uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // A leftover cache file is harmless: iOS clears the cache on its own.
  }
}

const PHOTO_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.heic',
  '.heif',
  '.gif',
  '.webp',
  '.tif',
  '.tiff',
  '.bmp',
  '.avif',
  '.dng',
]);
/** Cache folders that only ever hold photos made for a scan: everything in them is swept. */
const PHOTO_FOLDERS = new Set(['ImagePicker', 'Camera', 'ImageManipulator']);

/**
 * Deletes every photo file left in the app's cache: camera shots, picked photos and the copies
 * made for upload. A scan deletes its own files when it ends, but not if the app is closed in the
 * middle of one. Runs at app start, before any scan can begin. History's folder is skipped.
 */
export function sweepCachedPhotos(folder: Directory = Paths.cache): void {
  sweep(folder, 3, false, true);
}

function sweep(folder: Directory, depth: number, everything: boolean, top: boolean): void {
  if (depth < 0) return;
  let items: (Directory | File)[];
  try {
    items = folder.list();
  } catch {
    return;
  }
  for (const item of items) {
    try {
      if (item instanceof Directory) {
        if (top && item.name === HISTORY_FOLDER) continue;
        sweep(item, depth - 1, everything || PHOTO_FOLDERS.has(item.name), false);
      } else if (everything || PHOTO_EXTENSIONS.has(item.extension.toLowerCase())) {
        item.delete();
      }
    } catch {
      // One unavailable file must not prevent cleanup of the remaining photos.
    }
  }
}
