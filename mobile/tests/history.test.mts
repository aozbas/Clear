import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { createHistory } from '../src/lib/history.ts';
import type { HistoryStorage } from '../src/lib/history.ts';

const SCORES = {
  actinic_keratosis: 0.02,
  basal_cell_carcinoma: 0.02,
  melanoma: 0.02,
  nevus: 0.9,
  squamous_cell_carcinoma: 0.02,
  seborrheic_keratosis: 0.02,
};

/** A fake phone: an index string and a set of saved image names. */
function fakeStorage() {
  const state = {
    index: null as string | null,
    images: new Set<string>(),
    failNextWrite: false,
    stuckImages: new Set<string>(), // images that cannot be deleted
    folder: 'file:///app-one/history',
  };
  const storage: HistoryStorage = {
    async readIndex() {
      return state.index;
    },
    async writeIndex(json) {
      if (state.failNextWrite) {
        state.failNextWrite = false;
        throw new Error('disk full');
      }
      state.index = json;
    },
    async clearIndex() {
      state.index = null;
    },
    async saveImage(_source, name) {
      state.images.add(name);
    },
    imageUri(name) {
      return `${state.folder}/${name}`;
    },
    async deleteImage(name) {
      if (state.stuckImages.has(name)) throw new Error('file is busy');
      state.images.delete(name);
    },
    async clearImages() {
      state.images.clear();
    },
    async listImages() {
      return [...state.images];
    },
  };
  return { state, storage };
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    previewUri: 'file:///cache/preview.jpg',
    label: 'nevus',
    score: 0.9,
    modelVersion: 'test-model',
    classScores: { ...SCORES },
    ...overrides,
  };
}

describe('local history', () => {
  let fake: ReturnType<typeof fakeStorage>;
  let counter: number;
  let clock: number;

  function newHistory() {
    return createHistory(fake.storage, {
      makeId: () => `id-${(counter += 1)}`,
      now: () => new Date((clock += 1000)),
    });
  }

  beforeEach(() => {
    fake = fakeStorage();
    counter = 0;
    clock = Date.UTC(2026, 10, 3);
  });

  test('starts empty', async () => {
    assert.deepEqual(await newHistory().list(), []);
  });

  test('saves a result with its own copy of the preview, newest first', async () => {
    const history = newHistory();

    await history.save(input({ label: 'melanoma', score: 0.02, classScores: null }));
    const second = await history.save(input());
    const entries = await history.list();

    assert.equal(entries.length, 2);
    assert.equal(entries[0].id, second.id);
    assert.equal(entries[0].imageUri, 'file:///app-one/history/id-2.jpg');
    assert.equal(fake.state.images.size, 2);
  });

  test('finds one entry by id and returns null for an unknown id', async () => {
    const history = newHistory();
    const saved = await history.save(input());

    assert.equal((await history.get(saved.id))?.label, 'nevus');
    assert.equal(await history.get('missing'), null);
  });

  test('still finds the images after iOS moves the app folder', async () => {
    const history = newHistory();
    const saved = await history.save(input());

    fake.state.folder = 'file:///app-two/history';

    const [entry] = await history.list();
    assert.equal(entry.id, saved.id);
    assert.equal(entry.imageUri, 'file:///app-two/history/id-1.jpg');
  });

  test('never writes a full path into the saved index', async () => {
    await newHistory().save(input());

    assert.equal((fake.state.index as string).includes('file:///'), false);
  });

  test('saves a result that has no per-category scores', async () => {
    const history = newHistory();

    await history.save(input({ classScores: null }));

    assert.equal((await history.list())[0].classScores, undefined);
  });

  test('refuses a result it cannot trust and saves nothing', async () => {
    const history = newHistory();
    const bad = [
      input({ label: 'not_a_category' }),
      input({ score: 1.5 }),
      input({ modelVersion: '  ' }),
      input({ modelVersion: 'mock' }),
      input({ modelVersion: ' Mock ' }),
      input({ previewUri: '' }),
      input({ classScores: { ...SCORES, melanoma: 0.4 } }),
    ];

    for (const entry of bad) await assert.rejects(history.save(entry));

    assert.deepEqual(await history.list(), []);
    assert.equal(fake.state.images.size, 0);
  });

  test('removes the image again when writing the index fails', async () => {
    const history = newHistory();
    fake.state.failNextWrite = true;

    await assert.rejects(history.save(input()), /disk full/);

    assert.equal(fake.state.images.size, 0);
    assert.deepEqual(await history.list(), []);
  });

  test('deleting one entry removes it and its image and keeps the others', async () => {
    const history = newHistory();
    const first = await history.save(input());
    const second = await history.save(input());

    await history.remove(first.id);

    assert.deepEqual(
      (await history.list()).map((entry) => entry.id),
      [second.id],
    );
    assert.equal(fake.state.images.has('id-1.jpg'), false);
    assert.equal(fake.state.images.has('id-2.jpg'), true);
  });

  test('deleting an entry that does not exist is harmless', async () => {
    const history = newHistory();
    await history.save(input());

    await history.remove('missing');

    assert.equal((await history.list()).length, 1);
  });

  test('deleting several entries removes them and their images with one index write', async () => {
    const history = newHistory();
    await history.save(input());
    await history.save(input());
    const kept = await history.save(input());
    let writes = 0;
    const write = fake.storage.writeIndex;
    fake.storage.writeIndex = async (json) => {
      writes += 1;
      await write(json);
    };

    await history.removeMany(['id-1', 'id-2', 'missing']);

    assert.deepEqual(
      (await history.list()).map((entry) => entry.id),
      [kept.id],
    );
    assert.equal(writes, 1);
    assert.deepEqual([...fake.state.images], ['id-3.jpg']);
  });

  test('a preview that cannot be deleted is reported, and tidy removes it later', async () => {
    const history = newHistory();
    await history.save(input());
    const kept = await history.save(input());
    fake.state.stuckImages.add('id-1.jpg');

    await assert.rejects(history.removeMany(['id-1']), /could not be deleted/);

    assert.deepEqual(
      (await history.list()).map((entry) => entry.id),
      [kept.id],
    );
    assert.equal(fake.state.images.has('id-1.jpg'), true);
    fake.state.stuckImages.clear();
    await history.tidy();
    assert.deepEqual([...fake.state.images], ['id-2.jpg']);
  });

  test('deleting one entry whose preview is stuck is reported too', async () => {
    const history = newHistory();
    const entry = await history.save(input());
    fake.state.stuckImages.add('id-1.jpg');

    await assert.rejects(history.remove(entry.id), /could not be deleted/);
    assert.deepEqual(await history.list(), []);
  });

  test('a bulk retry still targets the failed preview after the index changed', async () => {
    const history = newHistory();
    const first = await history.save(input());
    const second = await history.save(input());
    const ids = [first.id, second.id, first.id];
    fake.state.stuckImages.add('id-1.jpg');
    await assert.rejects(history.removeMany(ids), /could not be deleted/);
    assert.deepEqual(await history.list(), []);
    assert.deepEqual([...fake.state.images], ['id-1.jpg']);
    await assert.rejects(history.removeMany(ids), /could not be deleted/);
    fake.state.stuckImages.clear();
    await history.removeMany(ids);
    assert.equal(fake.state.images.size, 0);
  });

  test('a deletion retry never creates a file path from an invalid id', async () => {
    const history = newHistory();
    const attempted: string[] = [];
    fake.storage.deleteImage = async (name) => {
      attempted.push(name);
    };
    await history.removeMany(['../outside', '', 'c:/other']);
    await history.remove('../sibling');
    assert.deepEqual(attempted, []);
  });

  test('retrying that delete keeps failing while the file is stuck, then removes it', async () => {
    const history = newHistory();
    const entry = await history.save(input());
    fake.state.stuckImages.add('id-1.jpg');
    await assert.rejects(history.remove(entry.id), /could not be deleted/);

    // Still stuck: the retry must not report success.
    await assert.rejects(history.remove(entry.id), /could not be deleted/);
    assert.ok(fake.state.images.has('id-1.jpg'));

    fake.state.stuckImages.delete('id-1.jpg');
    await history.remove(entry.id);
    assert.ok(!fake.state.images.has('id-1.jpg'));
  });

  test('tidy keeps every image a saved result points to', async () => {
    const history = newHistory();
    await history.save(input());
    await history.save(input());

    await history.tidy();

    assert.equal(fake.state.images.size, 2);
  });

  test('deleting several unknown entries, or none, writes nothing', async () => {
    const history = newHistory();
    await history.save(input());
    const before = fake.state.index;

    await history.removeMany(['missing']);
    await history.removeMany([]);

    assert.equal(fake.state.index, before);
    assert.equal((await history.list()).length, 1);
  });

  test('clearing removes every entry and every image', async () => {
    const history = newHistory();
    await history.save(input());
    await history.save(input());

    await history.clear();

    assert.deepEqual(await history.list(), []);
    assert.equal(fake.state.images.size, 0);
    assert.equal(fake.state.index, null);
  });

  test('Delete All notifies immediately and reads from a listener see the cleared index', async () => {
    const history = newHistory();
    const reads: ReturnType<typeof history.list>[] = [];
    const unsubscribe = history.subscribeToClear(() => reads.push(history.list()));
    await history.save(input());
    const deleting = history.clear();
    assert.equal(reads.length, 1);
    await deleting;
    assert.deepEqual(await reads[0], []);
    unsubscribe();
    await history.clear();
    assert.equal(reads.length, 1);
  });

  test('three saves at the same moment all survive', async () => {
    const history = newHistory();

    await Promise.all([history.save(input()), history.save(input()), history.save(input())]);

    assert.equal((await history.list()).length, 3);
  });

  test('damaged or tampered stored data is skipped, never shown', async () => {
    const history = newHistory();
    await history.save(input());
    const stored = JSON.parse(fake.state.index as string);
    const good = stored[0];
    const tampered = [
      ...stored,
      { ...good, id: 'other-1', image: '../escape.jpg' },
      { ...good, id: 'other-2', image: 'other-2.jpg', label: 'made_up' },
      { ...good, id: 'other-3', image: 'other-3.jpg', classScores: { ...SCORES, melanoma: 0.4 } },
      { ...good, id: 'Bad Id!', image: 'Bad Id!.jpg' },
      'not an object',
    ];
    fake.state.index = JSON.stringify(tampered);

    assert.deepEqual(
      (await history.list()).map((entry) => entry.id),
      [good.id],
    );

    await assert.rejects(history.tidy());
    await assert.rejects(history.save(input()));
    assert.equal(fake.state.index, JSON.stringify(tampered));
  });

  test('a corrupt index never triggers destructive cleanup or a replacement save', async () => {
    const history = newHistory();
    const entry = await history.save(input());
    for (const damaged of ['', '{ this is not json', '"a string"', 'null', '[{}]']) {
      fake.state.index = damaged;
      await assert.rejects(history.list());
      await assert.rejects(history.get(entry.id));
      await assert.rejects(history.tidy());
      await assert.rejects(history.save(input()));
      await assert.rejects(history.remove(entry.id));
      await assert.rejects(history.removeMany([entry.id]));
      assert.equal(fake.state.index, damaged);
      assert.deepEqual([...fake.state.images], ['id-1.jpg']);
    }
    // Explicit deletion must still work when the index cannot be read.
    await history.clear();
    assert.equal(fake.state.images.size, 0);
    assert.deepEqual(await history.list(), []);
  });
});
