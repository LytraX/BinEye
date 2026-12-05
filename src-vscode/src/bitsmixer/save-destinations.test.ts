/** @jest-environment node */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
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
    await destinations.forget(b, node);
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
    expect(await store.get(owner, 'save')).toBe(target);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

it('refuses open documents and picked or linked sources after their transport closes', async () => {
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
  } finally {
    await files.closeAll();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
