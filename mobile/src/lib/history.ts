import {
  isConsistentClassScores,
  isModelCategory,
  isModelVersion,
  type ClassScores,
} from './prediction.ts';

/**
 * Saved results live only on this phone: a small preview and the result, never the original photo.
 * The storage is passed in, so this logic runs in plain Node tests and on the phone.
 */

/** What is written to the phone. It keeps only the image's file name, never a full path, because
 *  iOS can move an app's storage folder and a saved full path would then point nowhere. */
type StoredEntry = {
  version: 1;
  /** Older API responses gave simulated answers the same ID as real ones. */
  mode?: 'model';
  id: string;
  createdAt: string;
  label: string;
  score: number;
  modelVersion: string;
  image: string;
  classScores?: ClassScores;
};

/** A saved result as the screens see it, with the image's current location filled in. */
export type HistoryEntry = Omit<StoredEntry, 'image' | 'version'> & { imageUri: string };

export type SaveInput = {
  /** A small preview image. The store keeps its own copy. */
  previewUri: string;
  label: string;
  score: number;
  modelVersion: string;
  classScores?: ClassScores | null;
};

/** What the store needs from the device. The phone version is in history-storage.ts. */
export type HistoryStorage = {
  readIndex(): Promise<string | null>;
  writeIndex(json: string): Promise<void>;
  clearIndex(): Promise<void>;
  /** Copies the preview into app storage under this file name. */
  saveImage(sourceUri: string, name: string): Promise<void>;
  /** The image's location right now. */
  imageUri(name: string): string;
  deleteImage(name: string): Promise<void>;
  clearImages(): Promise<void>;
  /** The names of every saved image file. */
  listImages(): Promise<string[]>;
};

export type History = {
  /** Changes as soon as Delete All is requested. Earlier scans cannot queue a new save. */
  readonly generation: number;
  subscribeToClear(listener: () => void): () => void;
  list(): Promise<HistoryEntry[]>;
  get(id: string): Promise<HistoryEntry | null>;
  save(input: SaveInput): Promise<HistoryEntry>;
  remove(id: string): Promise<void>;
  /** Deletes several results at once, including previews left by a previous failed attempt. */
  removeMany(ids: readonly string[]): Promise<void>;
  clear(): Promise<void>;
  /** Deletes image files no saved result points to (left by a deletion that failed). */
  tidy(): Promise<void>;
};

type Options = {
  now?: () => Date;
  makeId?: () => string;
};

export function imageNameFor(id: string): string {
  return `${id}.jpg`;
}

export function createHistory(storage: HistoryStorage, options: Options = {}): History {
  const now = options.now ?? (() => new Date());
  const makeId = options.makeId ?? defaultId;

  /** Deletes the files; rejects if any stayed on the phone, so the screen can say so. tidy()
   * removes them later. */
  async function deleteImages(names: readonly string[]): Promise<void> {
    const results = await Promise.allSettled(names.map((name) => storage.deleteImage(name)));
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (failed > 0) throw new Error(`${failed} saved preview(s) could not be deleted.`);
  }

  // Changes run one after another so two quick taps can never overwrite each other.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation, operation);
    queue = result.catch(() => undefined);
    return result;
  }

  async function readStored(allowPartial = false): Promise<StoredEntry[]> {
    const serialized = await storage.readIndex();
    if (serialized === null) return [];
    // Let screens read valid rows, but never tidy files or rewrite a damaged index. Only
    // an explicit Delete All can discard unreadable data.
    let value: unknown;
    try {
      value = JSON.parse(serialized);
    } catch {
      throw new Error('Unreadable History index.');
    }
    if (!Array.isArray(value)) throw new Error('Unreadable History index.');
    const entries = value.filter(isStoredEntry);
    if (entries.length !== value.length && (!allowPartial || !entries.length)) {
      throw new Error('Damaged History entries.');
    }
    return entries.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  function present(entry: StoredEntry): HistoryEntry {
    const { image, version: _version, ...rest } = entry;
    return { ...rest, imageUri: storage.imageUri(image) };
  }

  function removeMany(ids: readonly string[]) {
    // Restrict filenames to app-generated IDs, even when retrying a file absent from the index.
    const doomed = new Set(ids.filter((id) => /^[a-z0-9-]+$/.test(id)));
    return enqueue(async () => {
      const entries = await readStored();
      const kept = entries.filter((entry) => !doomed.has(entry.id));
      if (kept.length !== entries.length) await storage.writeIndex(JSON.stringify(kept));
      await deleteImages([...doomed].map(imageNameFor));
    });
  }

  let generation = 0;
  const clearListeners = new Set<() => void>();
  return {
    get generation() {
      return generation;
    },
    subscribeToClear(listener) {
      clearListeners.add(listener);
      return () => clearListeners.delete(listener);
    },
    async list() {
      await queue;
      return (await readStored(true)).map(present);
    },

    async get(id) {
      await queue;
      const entry = (await readStored(true)).find((candidate) => candidate.id === id);
      return entry ? present(entry) : null;
    },

    save(input) {
      return enqueue(async () => {
        validate(input);
        const entries = await readStored();
        const id = makeId();
        const image = imageNameFor(id);
        await storage.saveImage(input.previewUri, image);
        try {
          const entry: StoredEntry = {
            version: 1,
            mode: 'model',
            id,
            createdAt: now().toISOString(),
            label: input.label,
            score: input.score,
            modelVersion: input.modelVersion,
            image,
            classScores: input.classScores ?? undefined,
          };
          await storage.writeIndex(JSON.stringify([entry, ...entries]));
          return present(entry);
        } catch (error) {
          await storage.deleteImage(image).catch(() => undefined);
          throw error;
        }
      });
    },

    remove(id) {
      return removeMany([id]);
    },

    removeMany,

    clear() {
      generation += 1;
      const clearing = enqueue(async () => {
        await storage.clearIndex();
        await storage.clearImages();
      });
      // Hide old previews immediately. Any read a listener starts waits for the deletion.
      for (const listener of clearListeners) listener();
      return clearing;
    },

    tidy() {
      return enqueue(async () => {
        const kept = new Set((await readStored()).map((entry) => entry.image));
        const names = await storage.listImages();
        await Promise.allSettled(
          names.filter((name) => !kept.has(name)).map((name) => storage.deleteImage(name)),
        );
      });
    },
  };
}

function defaultId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function validate(input: SaveInput): void {
  if (!input.previewUri || !isModelCategory(input.label)) {
    throw new Error('This result cannot be saved.');
  }
  if (!Number.isFinite(input.score) || input.score < 0 || input.score > 1) {
    throw new Error('This result has an invalid score.');
  }
  if (!isModelVersion(input.modelVersion)) {
    throw new Error('This result has no model version.');
  }
  if (
    input.classScores != null &&
    !isConsistentClassScores(input.classScores, input.label, input.score)
  ) {
    throw new Error('This result has inconsistent category scores.');
  }
}

/** Anything unreadable or inconsistent is skipped, never shown. */
function isStoredEntry(value: unknown): value is StoredEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<StoredEntry>;
  const basicsValid =
    entry.version === 1 &&
    (entry.mode === undefined || entry.mode === 'model') &&
    typeof entry.id === 'string' &&
    /^[a-z0-9-]+$/.test(entry.id) &&
    typeof entry.createdAt === 'string' &&
    !Number.isNaN(Date.parse(entry.createdAt)) &&
    isModelCategory(entry.label) &&
    typeof entry.score === 'number' &&
    Number.isFinite(entry.score) &&
    entry.score >= 0 &&
    entry.score <= 1 &&
    isModelVersion(entry.modelVersion) &&
    entry.image === imageNameFor(entry.id);
  if (!basicsValid) return false;
  if (entry.classScores === undefined) return true;
  return isConsistentClassScores(entry.classScores, entry.label as string, entry.score as number);
}
