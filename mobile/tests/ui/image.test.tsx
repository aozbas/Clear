import { Directory, File } from 'expo-file-system';
import { ImageManipulator, type ImageManipulatorContext } from 'expo-image-manipulator';
import { makePreview, prepareForUpload, sweepCachedPhotos } from '@/lib/image';

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}));

function mockDecoder(width: number, height: number) {
  const saved = { uri: 'file:///cache/copy.jpg', width, height };
  const rendered = { saveAsync: jest.fn(), release: jest.fn() };
  const context = {
    renderAsync: jest.fn().mockResolvedValue(rendered),
    release: jest.fn(),
  };
  rendered.saveAsync.mockImplementation(async () => {
    await Promise.resolve();
    expect(rendered.release).not.toHaveBeenCalled();
    expect(context.release).not.toHaveBeenCalled();
    return saved;
  });
  jest
    .mocked(ImageManipulator.manipulate)
    .mockReturnValueOnce(context as unknown as ImageManipulatorContext);
  return { saved, rendered, context };
}

test.each([
  [1280, 960],
  [960, 1280],
  [320, 240],
])('upload uses the decoder’s oriented dimensions (%i × %i)', async (width, height) => {
  const { saved, rendered, context } = mockDecoder(width, height);
  const original = 'file:///cache/original.heic';

  await expect(prepareForUpload(original)).resolves.toEqual(saved);

  expect(ImageManipulator.manipulate).toHaveBeenLastCalledWith(original, {
    maxWidth: 1280,
    maxHeight: 1280,
  });
  expect(rendered.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.9 });
  expect(rendered.release).toHaveBeenCalledTimes(1);
  expect(context.release).toHaveBeenCalledTimes(1);
});

test('a portrait preview limits width while preserving its taller height', async () => {
  const { saved, rendered, context } = mockDecoder(512, 683);
  const upload = 'file:///cache/upload.jpg';

  await expect(makePreview(upload)).resolves.toEqual(saved);

  expect(ImageManipulator.manipulate).toHaveBeenLastCalledWith(upload, { maxWidth: 512 });
  expect(rendered.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.72 });
  expect(rendered.release).toHaveBeenCalledTimes(1);
  expect(context.release).toHaveBeenCalledTimes(1);
});

test('a failed decode releases the context without saving', async () => {
  const { rendered, context } = mockDecoder(0, 0);
  context.renderAsync.mockRejectedValueOnce(new Error('decode failed'));

  await expect(prepareForUpload('file:///cache/photo.heic')).rejects.toThrow('decode failed');

  expect(rendered.saveAsync).not.toHaveBeenCalled();
  expect(context.release).toHaveBeenCalledTimes(1);
});

test('a failed save releases both native objects', async () => {
  const { rendered, context } = mockDecoder(512, 341);
  rendered.saveAsync.mockRejectedValueOnce(new Error('disk full'));

  await expect(makePreview('file:///cache/upload.jpg')).rejects.toThrow('disk full');

  expect(rendered.release).toHaveBeenCalledTimes(1);
  expect(context.release).toHaveBeenCalledTimes(1);
});

// The in-memory cache records which files the cleanup routine deletes.
jest.mock('expo-file-system', () => {
  const deleted: string[] = [];
  class MockFile {
    name: string;
    extension: string;
    constructor(mockName: string, mockExtension: string) {
      this.name = mockName;
      this.extension = mockExtension;
    }
    delete() {
      deleted.push(this.name);
    }
  }
  class MockDirectory {
    items: unknown[];
    name: string;
    constructor(mockItems: unknown[], mockName = '') {
      this.items = mockItems;
      this.name = mockName;
    }
    list() {
      return this.items;
    }
  }
  return { File: MockFile, Directory: MockDirectory, Paths: { cache: null }, __deleted: deleted };
});

type Made = { new (...args: unknown[]): unknown };
const file = (name: string) =>
  new (File as unknown as Made)(name, name.slice(name.lastIndexOf('.')));
const folder = (...items: unknown[]) => new (Directory as unknown as Made)(items) as Directory;
const named = (name: string, ...items: unknown[]) =>
  new (Directory as unknown as Made)(items, name) as Directory;
const deleted = (jest.requireMock('expo-file-system') as { __deleted: string[] }).__deleted;

test('every photo left in the cache is deleted, other files are kept', () => {
  const cache = folder(
    file('prepared.jpg'),
    file('notes.json'),
    folder(file('camera.JPG'), folder(file('picked.heic'), file('manifest.plist'))),
  );

  sweepCachedPhotos(cache);

  expect(deleted.sort()).toEqual(['camera.JPG', 'picked.heic', 'prepared.jpg']);
});

test('a picked GIF or WebP is swept too, and everything in the picker and camera folders', () => {
  deleted.length = 0;
  const cache = folder(
    file('picked.gif'),
    file('settings.json'),
    named('ImagePicker', file('original.raw'), file('picked.webp')),
    named('Camera', file('shot.unknown')),
    named('Other', file('keep.bin')),
  );

  sweepCachedPhotos(cache);

  expect(deleted.sort()).toEqual(['original.raw', 'picked.gif', 'picked.webp', 'shot.unknown']);
});

test('one undeletable cache file does not prevent deleting the next photo', () => {
  deleted.length = 0;
  const stuck = file('stuck.jpg') as File;
  jest.spyOn(stuck, 'delete').mockImplementation(() => {
    throw new Error('file is busy');
  });
  sweepCachedPhotos(folder(stuck, file('next.jpg')));

  expect(stuck.delete).toHaveBeenCalled();
  expect(deleted).toEqual(['next.jpg']);
});

test("History's previews in the cache are never swept", () => {
  deleted.length = 0;
  const cache = folder(
    file('left.jpg'),
    named('history', file('saved.jpg')),
    named('Other', named('history', file('stray.jpg'))),
  );

  sweepCachedPhotos(cache);

  expect(deleted.sort()).toEqual(['left.jpg', 'stray.jpg']);
});
