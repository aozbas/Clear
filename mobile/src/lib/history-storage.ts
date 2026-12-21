import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { createHistory, type HistoryStorage } from './history';
import { HISTORY_FOLDER } from './image';

const INDEX_KEY = 'clear.history.v1';

/**
 * Previews are kept in the cache because iOS leaves the cache out of iCloud Backup. iOS may also
 * clear it when storage runs low: the result then stays in History with an empty square.
 */
function folder(): Directory {
  return new Directory(Paths.cache, HISTORY_FOLDER);
}

/** Where earlier versions kept previews: Documents, which iCloud backs up. */
function oldFolder(): Directory {
  return new Directory(Paths.document, 'history');
}

/**
 * Moves any previews left in the old folder into the cache, then removes the old folder once it
 * is empty. A preview that cannot be moved is deleted instead: History shows only the cache copy,
 * so the old one would never be seen, only backed up. What can be neither moved nor deleted stays
 * and is tried again at the next start.
 */
export async function moveOldPreviews(): Promise<void> {
  const old = oldFolder();
  if (!old.exists) return;
  const target = folder();
  try {
    target.create({ intermediates: true, idempotent: true });
  } catch {
    // No cache folder: nothing can move, so every old preview is deleted below instead.
  }
  let left = 0;
  for (const item of old.list()) {
    try {
      if (!(item instanceof File)) left += 1;
      else if (new File(target, item.name).exists) item.delete();
      else await item.move(target);
    } catch {
      try {
        item.delete();
      } catch {
        left += 1;
      }
    }
  }
  if (left === 0) old.delete();
}

// The move runs once, before History first reads its list, so a screen never shows a preview that
// is still on its way. Every History read and change starts with that list, except Delete All,
// which deletes both folders anyway.
let moved: Promise<void> | null = null;
function ready(): Promise<void> {
  moved ??= moveOldPreviews().catch(() => undefined);
  return moved;
}

/** Tries every one, even after a failure, then reports a failure so the screen can say so. */
function deleteAll(items: readonly (File | Directory)[]): void {
  let failed: unknown = null;
  for (const item of items) {
    try {
      if (item.exists) item.delete();
    } catch (error) {
      failed ??= error;
    }
  }
  if (failed) throw failed;
}

/** The phone's real storage: a small index in AsyncStorage and the preview images in a folder. */
const storage: HistoryStorage = {
  async readIndex() {
    await ready();
    // On iOS getItem turns an empty string into null. Preserve it so a damaged
    // index blocks automatic cleanup and saves until an explicit Delete All.
    const [[, index]] = await AsyncStorage.multiGet([INDEX_KEY]);
    return index;
  },
  writeIndex: (json) => AsyncStorage.setItem(INDEX_KEY, json),
  clearIndex: () => AsyncStorage.removeItem(INDEX_KEY),

  async saveImage(sourceUri, name) {
    const directory = folder();
    directory.create({ intermediates: true, idempotent: true });
    await new File(sourceUri).copy(new File(directory, name));
  },

  imageUri: (name) => new File(folder(), name).uri,

  // A preview that could not be moved may still be in the old folder: delete it there too.
  async deleteImage(name) {
    deleteAll([new File(folder(), name), new File(oldFolder(), name)]);
  },

  async clearImages() {
    deleteAll([folder(), oldFolder()]);
  },

  // Both folders, so tidy() also finds a deleted result's preview that could not be moved.
  async listImages() {
    const names = new Set<string>();
    for (const directory of [folder(), oldFolder()]) {
      if (!directory.exists) continue;
      for (const item of directory.list()) if (item instanceof File) names.add(item.name);
    }
    return [...names];
  },
};

/** The one History used by every screen. */
export const history = createHistory(storage);
