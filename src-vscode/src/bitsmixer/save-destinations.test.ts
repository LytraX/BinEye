/** @jest-environment node */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { pinEntryForms } from '@shared/tools/bitsmixer/links/save-bindings';
import { SaveDestinations } from './save-destinations';
import { steady } from './library-host-support';
import { assertSaveDestinationAvailable, OpenFiles } from './files';

jest.setTimeout(30_000);

it('opens only saved bindings under the exact document owner and node', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-destinations-'));
  try {
    const destinations = new SaveDestinations(dir, steady);
    const a = 'doc-id /sheets/a';
    const b = 'doc-id /sheets/b';
    const c = 'doc-id /sheets/c';
    const node = 'save';
    const target = path.join(dir, 'value.bin');
    const dialog = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(target);
    expect(await destinations.choose(a, node, dialog)).toBeNull();
    expect(await destinations.get(a, node)).toBeNull();
    expect(await destinations.choose(a, node, dialog)).toBe(target);
    expect(await destinations.get(a, 'other')).toBeNull();
    expect(await destinations.get(b, node)).toBeNull();
    expect(await destinations.offer(b, node)).toBe(target);
    expect(await destinations.get('different-id /sheets/b', node)).toBeNull();
    await destinations.copy(a, c);
    expect(await destinations.get(c, node)).toBe(target);
    expect(await destinations.get(b, node)).toBeNull();
    expect(await destinations.adopt(b, node)).toBe(target);
    expect(await destinations.get(b, node)).toBe(target);
    expect(await destinations.holds(b, target, false)).toBe(true);
    expect(await destinations.holds(b, target, true)).toBe(false);
    expect(await destinations.holds(b, dir, true)).toBe(false);
    await destinations.choose(b, 'folder:save', () => Promise.resolve(dir));
    expect(await destinations.holds(b, dir, true)).toBe(true);
    expect(await destinations.holds(b, dir, false)).toBe(false);
    expect(await destinations.holds(a, dir, true)).toBe(false);
    await destinations.forget(b, node);
    expect(await destinations.holds(b, target, false)).toBe(false);
    await destinations.prune(c, []);
    const reopened = new SaveDestinations(dir, steady);
    expect(await reopened.get(a, node)).toBe(target);
    expect(await reopened.get(b, node)).toBeNull();
    expect(await reopened.get(c, node)).toBeNull();
    await Promise.all([
      destinations.choose(a, 'first', () => Promise.resolve(target)),
      reopened.choose(a, 'second', () => Promise.resolve(target)),
    ]);
    expect(await destinations.get(a, 'first')).toBe(target);
    expect(await reopened.get(a, 'second')).toBe(target);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('preserves a corrupt map and accepts choices in the recovered store', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-corrupt-'));
  try {
    const root = path.join(dir, 'bitsmixer');
    await fs.mkdir(root);
    await fs.writeFile(path.join(root, 'save-destinations.json'), '{broken');
    const store = new SaveDestinations(dir, steady);
    const owner = 'doc-id /sheets/a';
    expect(await store.status(owner, 'save')).toEqual({ target: null, offer: null, corrupt: true });
    const preserved = (await fs.readdir(root)).find(name => name.endsWith('.corrupt'));
    if (!preserved) throw new Error('Missing preserved map');
    expect(await fs.readFile(path.join(root, preserved), 'utf8')).toBe('{broken');
    const target = path.join(dir, 'value.bin');
    await store.choose(owner, 'save', () => Promise.resolve(target));
    expect(await store.status(owner, 'save')).toEqual({ target, offer: null, corrupt: false });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('leaves a map in place when it cannot read it', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-unreadable-'));
  try {
    const root = path.join(dir, 'bitsmixer');
    const map = path.join(root, 'save-destinations.json');
    await fs.mkdir(map, { recursive: true });
    const store = new SaveDestinations(dir, steady);
    await expect(store.status('doc-id /sheets/a', 'save')).rejects.toMatchObject({
      code: 'save-destinations-unreadable',
    });
    expect((await fs.stat(map)).isDirectory()).toBe(true);
    expect((await fs.readdir(root)).some(name => name.endsWith('.corrupt'))).toBe(false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('refuses open documents and sources held by the page until their last reader leaves', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-reader-'));
  const files = new OpenFiles();
  try {
    const source = path.join(dir, 'source.bin');
    const hard = path.join(dir, 'hard.bin');
    const doc = path.join(dir, 'open.bineye');
    await fs.writeFile(source, 'source');
    await fs.writeFile(doc, 'document');
    await fs.link(source, hard);
    const { token } = await files.open(source, true);
    await files.close(token);
    const second = await files.open(hard, true);
    await files.close(second.token);
    files.setLiveSources([token, second.token]);
    const editors = [
      { file: null, editor: { files } },
      { file: doc, editor: null },
    ];
    for (const file of [source, hard, doc]) {
      await expect(assertSaveDestinationAvailable(file, editors)).rejects.toMatchObject({
        code: 'being-read',
        message: 'this file is being read by the sheet',
      });
    }
    await expect(
      assertSaveDestinationAvailable(path.join(dir, 'new.bin'), editors)
    ).resolves.toBeUndefined();
    files.setLiveSources([second.token]);
    await expect(assertSaveDestinationAvailable(source, editors)).rejects.toMatchObject({
      code: 'being-read',
    });
    files.setLiveSources([]);
    await expect(assertSaveDestinationAvailable(source, editors)).resolves.toBeUndefined();
    files.setLiveSources([token]);
    await expect(assertSaveDestinationAvailable(hard, editors)).rejects.toMatchObject({
      code: 'being-read',
    });
  } finally {
    await files.closeAll();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('keeps sidebar pins beside destinations: copied on Save As, pruned on open, kept on disk', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-pins-'));
  try {
    const store = new SaveDestinations(dir, steady);
    const a = 'doc-id /sheets/a';
    const b = 'doc-id /sheets/b';
    const target = path.join(dir, 'value.bin');
    await store.choose(a, 'save-1', () => Promise.resolve(target));
    await store.setPins(a, 's1', ['n2', 'n5']);
    await store.setPins(a, 's2', ['n7']);
    expect(await store.pins(a, 's1')).toEqual(['n2', 'n5']);
    expect(await store.get(a, 'save-1')).toBe(target);
    // A pins entry is no destination: never offered to a node
    expect(await store.offer(b, 'pins:s1')).toBeNull();
    await store.copy(a, b);
    expect(await store.pins(b, 's1')).toEqual(['n2', 'n5']);
    expect(await store.get(b, 'save-1')).toBe(target);
    // An open names the document's sheets and monitors: the rest goes, the destination stays
    await store.prune(b, ['save-1'], { s1: ['n5'] });
    expect(await store.pins(b, 's1')).toEqual(['n5']);
    expect(await store.pins(b, 's2')).toEqual([]);
    expect(await store.get(b, 'save-1')).toBe(target);
    // A Report's mode and the lock are in the entry's own letters: kept as an id is
    await store.setPins(b, 's1', ['n1..preview..lock', 'n5']);
    await store.prune(b, ['save-1'], { s1: ['n5', ...pinEntryForms('n1', true)] });
    expect(await store.pins(b, 's1')).toEqual(['n1..preview..lock', 'n5']);
    await store.setPins(b, 's1', ['n5']);
    // A prune without the sheets leaves the pins as they are
    await store.prune(a, ['save-1']);
    expect(await store.pins(a, 's2')).toEqual(['n7']);
    await store.setPins(a, 's1', []);
    const reopened = new SaveDestinations(dir, steady);
    expect(await reopened.pins(a, 's1')).toEqual([]);
    expect(await reopened.pins(a, 's2')).toEqual(['n7']);
    expect(await reopened.pins(b, 's1')).toEqual(['n5']);
    expect(await reopened.get(a, 'save-1')).toBe(target);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('writes the pins of several sheets at once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bineye-save-sheet-pins-'));
  try {
    const store = new SaveDestinations(dir, steady);
    const owner = 'doc-id /sheets/saved';
    await store.setPins(owner, 's2', ['n9']);
    await store.setPins(owner, 's3', ['n8']);
    await store.setSheetPins(owner, { s1: ['n2', 'n4'], s2: [] });
    await store.setSheetPins(owner, {});
    const reopened = new SaveDestinations(dir, steady);
    expect(await reopened.pins(owner, 's1')).toEqual(['n2', 'n4']);
    expect(await reopened.pins(owner, 's2')).toEqual([]);
    expect(await reopened.pins(owner, 's3')).toEqual(['n8']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
