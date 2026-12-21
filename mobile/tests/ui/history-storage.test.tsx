// The in-memory file system tracks files and directories separately. Moves and copies run
// asynchronously, require an existing source and target directory, and reject overwrites.
jest.mock('expo-file-system', () => {
  const files = new Set<string>();
  const folders = new Set<string>();
  const failMove = new Set<string>();
  const failDelete = new Set<string>();
  const failCreate = new Set<string>();
  const later = () => new Promise((resolve) => setTimeout(resolve, 0));
  // A path given whole is resolved like the real one: %2E is a dot, // is one slash, and .. goes
  // up a folder.
  const resolve = (uri: string) => {
    const [scheme, path] = decodeURI(uri.replace(/%2e/gi, '.')).split('://');
    const parts = path
      .split('/')
      .filter((part, index) => index === 0 || part !== '')
      .reduce<string[]>(
        (kept, part) => (part === '..' ? kept.slice(0, -1) : part === '.' ? kept : [...kept, part]),
        [],
      );
    return `${scheme}://${parts.join('/')}`;
  };
  class MockDirectory {
    uri: string;
    name: string;
    constructor(parent: MockDirectory | string, name?: string) {
      this.uri = typeof parent === 'string' ? parent : `${parent.uri}${name}/`;
      this.name = name ?? '';
    }
    get exists() {
      return folders.has(this.uri);
    }
    create() {
      if (failCreate.has(this.uri)) throw new Error('create failed');
      folders.add(this.uri);
    }
    delete() {
      if (failDelete.has(this.uri)) throw new Error('delete failed');
      folders.delete(this.uri);
      for (const path of [...files]) if (path.startsWith(this.uri)) files.delete(path);
    }
    list() {
      return [...files]
        .filter((path) => path.startsWith(this.uri) && !path.slice(this.uri.length).includes('/'))
        .map((path) => new MockFile(path));
    }
  }
  class MockFile {
    uri: string;
    name: string;
    constructor(parent: MockDirectory | string, name?: string) {
      this.uri = typeof parent === 'string' ? resolve(parent) : `${parent.uri}${name}`;
      this.name = this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get exists() {
      return files.has(this.uri);
    }
    delete() {
      if (failDelete.has(this.uri)) throw new Error('delete failed');
      files.delete(this.uri);
    }
    async move(target: MockDirectory) {
      await later();
      if (failMove.has(this.name)) throw new Error('move failed');
      if (!files.has(this.uri)) throw new Error('no such file');
      if (!folders.has(target.uri)) throw new Error('no such folder');
      if (files.has(`${target.uri}${this.name}`)) throw new Error('already exists');
      files.delete(this.uri);
      files.add(`${target.uri}${this.name}`);
    }
    async copy(target: MockFile) {
      await later();
      if (!files.has(this.uri)) throw new Error('no such file');
      if (!folders.has(target.uri.slice(0, target.uri.lastIndexOf('/') + 1))) {
        throw new Error('no such folder');
      }
      if (files.has(target.uri)) throw new Error('already exists');
      files.add(target.uri);
    }
  }
  return {
    File: MockFile,
    Directory: MockDirectory,
    Paths: {
      get document() {
        return new MockDirectory('file:///app/Documents/');
      },
      get cache() {
        return new MockDirectory('file:///app/Library/Caches/');
      },
    },
    __fs: { files, folders, failMove, failDelete, failCreate },
  };
});

type Fs = {
  files: Set<string>;
  folders: Set<string>;
  failMove: Set<string>;
  failDelete: Set<string>;
  failCreate: Set<string>;
};

const OLD = 'file:///app/Documents/history/';
const NEW = 'file:///app/Library/Caches/history/';
const TEMP = 'file:///app/Library/Caches/ImageManipulator/';

// These tests move existing files. Avoid loading Expo's native JPEG renderer on every reset.
jest.mock('expo-image-manipulator', () => ({}));

// AsyncStorage 2.2.0 on iOS preserves empty strings in multiGet only. Its Jest mock
// converts them to null in both methods, hiding the distinction from a missing key.
jest.mock('@react-native-async-storage/async-storage', () => {
  const data = new Map<string, string>();
  return {
    getItem: async (key: string) => data.get(key) || null,
    multiGet: async (keys: string[]) => keys.map((key) => [key, data.get(key) ?? null]),
    setItem: async (key: string, value: string) => void data.set(key, value),
    removeItem: async (key: string) => void data.delete(key),
  };
});

/** A fresh app start: new modules, an empty file system and an empty index. */
function start() {
  jest.resetModules();
  const fs = (jest.requireMock('expo-file-system') as { __fs: Fs }).__fs;
  const storage = require('@/lib/history-storage') as typeof import('@/lib/history-storage');
  const image = require('@/lib/image') as typeof import('@/lib/image');
  const asyncModule = require('@react-native-async-storage/async-storage');
  const asyncStorage = (asyncModule.default ?? asyncModule) as {
    setItem(key: string, value: string): Promise<void>;
    getItem(key: string): Promise<string | null>;
  };
  return { fs, ...storage, ...image, asyncStorage };
}

const saved = (id: string) => ({
  version: 1,
  id,
  createdAt: '2026-12-01T10:00:00.000Z',
  label: 'melanoma',
  score: 0.5,
  modelVersion: 'test',
  image: `${id}.jpg`,
});

test('a missing index allows orphan cleanup, but a damaged empty index protects previews', async () => {
  const { fs, history, asyncStorage } = start();
  fs.folders.add(NEW);
  fs.files.add(`${NEW}kept.jpg`);
  fs.files.add(`${TEMP}preview.jpg`);
  await asyncStorage.setItem('clear.history.v1', '');
  expect(await asyncStorage.getItem('clear.history.v1')).toBeNull();

  await expect(history.list()).rejects.toThrow('Unreadable History index');
  await expect(history.tidy()).rejects.toThrow('Unreadable History index');
  await expect(history.remove('kept')).rejects.toThrow('Unreadable History index');
  await expect(
    history.save({
      previewUri: `${TEMP}preview.jpg`,
      label: 'nevus',
      score: 0.9,
      modelVersion: 'test',
    }),
  ).rejects.toThrow('Unreadable History index');
  expect(fs.files.has(`${NEW}kept.jpg`)).toBe(true);

  // An explicit Delete All can still discard the damaged index.
  await history.clear();
  expect(fs.files.has(`${NEW}kept.jpg`)).toBe(false);
  expect(await history.list()).toEqual([]);
  fs.folders.add(NEW);
  fs.files.add(`${NEW}orphan.jpg`);
  await history.tidy();
  expect(fs.files.has(`${NEW}orphan.jpg`)).toBe(false);
});

test('a saved preview goes to the cache, which iCloud does not back up', async () => {
  const { fs, history } = start();
  fs.folders.add(TEMP);
  fs.files.add(`${TEMP}preview.jpg`);

  const entry = await history.save({
    previewUri: `${TEMP}preview.jpg`,
    label: 'melanoma',
    score: 0.5,
    modelVersion: 'test',
  });

  expect(entry.imageUri).toBe(`${NEW}${entry.id}.jpg`);
  expect(fs.files.has(`${NEW}${entry.id}.jpg`)).toBe(true);
  expect([...fs.files].some((path) => path.startsWith('file:///app/Documents/'))).toBe(false);
});

test('old previews in Documents move to the cache and the old folder goes', async () => {
  const { fs, moveOldPreviews } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}a.jpg`);
  fs.files.add(`${OLD}b.jpg`);
  fs.files.add(`${NEW}b.jpg`); // already moved once: the old copy is just deleted

  await moveOldPreviews();

  expect([...fs.files].sort()).toEqual([`${NEW}a.jpg`, `${NEW}b.jpg`]);
  expect(fs.folders.has(OLD)).toBe(false);
});

test('a preview that cannot be moved is deleted, so none stays where iCloud backs it up', async () => {
  const { fs, moveOldPreviews } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}a.jpg`);
  fs.files.add(`${OLD}stuck.jpg`);
  fs.failMove.add('stuck.jpg');

  await moveOldPreviews();

  expect(fs.files.has(`${NEW}a.jpg`)).toBe(true);
  expect(fs.files.has(`${OLD}stuck.jpg`)).toBe(false);
  expect(fs.folders.has(OLD)).toBe(false);
});

test('if the cache folder cannot be made, the old previews are deleted instead', async () => {
  const { fs, moveOldPreviews } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}a.jpg`);
  fs.failCreate.add(NEW);

  await moveOldPreviews();

  expect(fs.files.size).toBe(0);
  expect(fs.folders.has(OLD)).toBe(false);
});

test('a preview that can be neither moved nor deleted keeps the old folder for the next start', async () => {
  const { fs, moveOldPreviews } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}stuck.jpg`);
  fs.failMove.add('stuck.jpg');
  fs.failDelete.add(`${OLD}stuck.jpg`);

  await moveOldPreviews();

  expect(fs.files.has(`${OLD}stuck.jpg`)).toBe(true);
  expect(fs.folders.has(OLD)).toBe(true);
});

test('with no old folder nothing is created', async () => {
  const { fs, moveOldPreviews } = start();

  await moveOldPreviews();

  expect(fs.folders.size).toBe(0);
});

test('History shows its list only after the old previews have moved', async () => {
  const { fs, history, asyncStorage } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}abc.jpg`);
  await asyncStorage.setItem('clear.history.v1', JSON.stringify([saved('abc')]));

  const [entry] = await history.list();

  expect(entry.imageUri).toBe(`${NEW}abc.jpg`);
  expect(fs.files.has(`${NEW}abc.jpg`)).toBe(true);
});

test('Delete All right at start leaves no preview in either folder', async () => {
  const { fs, history, asyncStorage } = start();
  fs.folders.add(OLD);
  fs.folders.add(NEW);
  fs.files.add(`${OLD}a.jpg`);
  fs.files.add(`${OLD}b.jpg`);
  fs.files.add(`${NEW}c.jpg`);
  fs.failMove.add('b.jpg');
  const index = JSON.stringify([saved('a'), saved('b'), saved('c')]);
  await asyncStorage.setItem('clear.history.v1', index);

  await history.clear();

  expect(fs.files.size).toBe(0);
  expect(await asyncStorage.getItem('clear.history.v1')).toBeNull();
});

test('deleting a result whose preview could not be moved deletes the old copy too', async () => {
  const { fs, history, asyncStorage } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}stuck.jpg`);
  fs.failMove.add('stuck.jpg');
  fs.failDelete.add(`${OLD}stuck.jpg`);
  await asyncStorage.setItem('clear.history.v1', JSON.stringify([saved('stuck')]));
  await history.list(); // the move at start leaves it behind
  fs.failDelete.clear();

  await history.remove('stuck');

  expect(fs.files.size).toBe(0);
});

test('Delete All still empties the old folder when the cache folder cannot be deleted', async () => {
  const { fs, history } = start();
  fs.folders.add(OLD);
  fs.folders.add(NEW);
  fs.files.add(`${OLD}stuck.jpg`);
  fs.files.add(`${NEW}c.jpg`);
  fs.failMove.add('stuck.jpg');
  fs.failDelete.add(NEW);

  await expect(history.clear()).rejects.toThrow('delete failed');

  expect([...fs.files]).toEqual([`${NEW}c.jpg`]);
});

test("tidying at start removes a deleted result's preview that could not be moved", async () => {
  const { fs, history, asyncStorage } = start();
  fs.folders.add(OLD);
  fs.files.add(`${OLD}stuck.jpg`);
  fs.files.add(`${OLD}kept.jpg`);
  fs.failMove.add('stuck.jpg');
  fs.failMove.add('kept.jpg');
  fs.failDelete.add(`${OLD}stuck.jpg`);
  fs.failDelete.add(`${OLD}kept.jpg`);
  await asyncStorage.setItem('clear.history.v1', JSON.stringify([saved('kept')]));
  await history.list(); // the move at start leaves both behind
  fs.failDelete.clear();

  await history.tidy();

  expect([...fs.files]).toEqual([`${OLD}kept.jpg`]);
});

test('a result whose preview iOS cleared still opens', async () => {
  const { history, asyncStorage } = start();
  await asyncStorage.setItem('clear.history.v1', JSON.stringify([saved('gone')]));

  const entry = await history.get('gone');

  expect(entry?.label).toBe('melanoma');
  expect(entry?.imageUri).toBe(`${NEW}gone.jpg`);
});

test('a History preview is never deleted as a temporary file, by any path', () => {
  const { fs, deleteCachedFile } = start();
  fs.files.add(`${NEW}kept.jpg`);
  fs.files.add(`${TEMP}temp.jpg`);

  deleteCachedFile(`${NEW}kept.jpg`);
  deleteCachedFile(`${TEMP}../history/kept.jpg`);
  deleteCachedFile(`${TEMP}%2E%2E/history/kept.jpg`);
  deleteCachedFile('file:///app/Library/Caches//history/kept.jpg');
  deleteCachedFile(`${TEMP}temp.jpg`);

  expect([...fs.files]).toEqual([`${NEW}kept.jpg`]);
});
