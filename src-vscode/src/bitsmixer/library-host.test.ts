/**
 * @jest-environment node
 *
 * BitsMixer's chain library in the extension host (library-host.ts), in a temp folder: the whole write, two hosts on one folder, and the commit fence
 * (library-host-support.ts)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { removedStamp } from '@shared/format/bitsmixer';
import { rev, testFileText } from '@shared/tools/bitsmixer/library/test-support';
import { LibraryStore } from '@shared/tools/bitsmixer/library/store';
import { BmHostError } from './channel';
import { LibraryHost, nodeFolder, fileLock } from './library-host';
import {
  chainFile,
  id1,
  id2,
  lib,
  lockFile,
  tempDir,
  setUpTempDir,
  steady,
} from './library-host-support';

setUpTempDir();
jest.setTimeout(30_000);

describe('the folder', () => {
  test('a write: the whole text, no temp file left, under <globalStorage>/bitsmixer/library', async () => {
    const host = new LibraryHost(tempDir(), steady);
    expect(host.root).toBe(lib());
    expect(await host.store.write(id1, testFileText(1, 1), null)).toEqual({
      ok: true,
      revision: rev(1),
    });
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
    // The lock file went with the write
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  test('a text of any characters is written as it is', async () => {
    const folder = nodeFolder(lib());
    const text = `{"name":"${'\u{1F600}αβγ'.repeat(50)}"}`;
    await folder.write('chains', `${id1}.json`, text);
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(text);
  });

  test('a list before anything was written: empty, nothing made', async () => {
    const host = new LibraryHost(tempDir(), steady);
    expect(await host.store.list()).toEqual({ ok: true, chains: [] });
    expect(await host.store.listRemoved()).toEqual({ ok: true, removed: [] });
  });

  test('a failed write leaves the old file and no temp file', async () => {
    const folder = nodeFolder(lib());
    await folder.write('chains', `${id1}.json`, 'old');
    // The target is a folder now: the rename fails
    fs.rmSync(chainFile(id1));
    fs.mkdirSync(chainFile(id1));
    fs.writeFileSync(path.join(chainFile(id1), 'x'), '');
    await expect(folder.write('chains', `${id1}.json`, 'new')).rejects.toThrow();
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
  });

  test('open removes the temp files a killed writer left', async () => {
    const host = new LibraryHost(tempDir(), steady);
    await host.store.write(id1, testFileText(1, 1), null);
    fs.writeFileSync(`${chainFile(id1)}.0a1b2c3d4e5f.tmp`, '{"tool":"bitsmixer-libr');
    expect(await host.store.open()).toEqual({ ok: true, swept: 1, repaired: 0 });
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
  });

  test('remove and restore move the file', async () => {
    const host = new LibraryHost(tempDir(), steady);
    await host.store.write(id1, testFileText(1, 1), null);
    const stamp = removedStamp(Date.UTC(2026, 10, 29));
    const r = await host.store.remove(id1, rev(1), stamp);
    expect(r).toEqual({ ok: true, name: `${id1}.${stamp}.json` });
    expect(fs.readdirSync(path.join(lib(), 'removed'))).toEqual([`${id1}.${stamp}.json`]);
    expect(fs.existsSync(chainFile(id1))).toBe(false);
    expect(await host.store.restore(`${id1}.${stamp}.json`)).toEqual({ ok: true, id: id1 });
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
  });
});

describe('two windows (two extension hosts on one folder)', () => {
  test('two writes to one chain: one wins, the other gets changed since read', async () => {
    const a = new LibraryHost(tempDir(), steady);
    const b = new LibraryHost(tempDir(), steady);
    await a.store.write(id1, testFileText(1, 1), null);
    const results = await Promise.all([
      a.store.write(id1, testFileText(1, 2, 'from a'), rev(1)),
      b.store.write(id1, testFileText(1, 3, 'from b'), rev(1)),
    ]);
    const won = results.filter(r => r.ok);
    const lost = results.filter(r => !r.ok);
    expect(won).toHaveLength(1);
    expect(lost).toEqual([
      { ok: false, code: 'changed', current: fs.readFileSync(chainFile(id1), 'utf8') },
    ]);
  });

  test('scenario 7: read, removed and added again, then the stale write is refused', async () => {
    const a = new LibraryHost(tempDir(), steady);
    const c = new LibraryHost(tempDir(), steady);
    await a.store.write(id1, testFileText(1, 1), null);
    const readByC = rev(1);
    await a.store.remove(id1, rev(1), removedStamp(Date.UTC(2026, 10, 29)));
    await a.store.write(id1, testFileText(1, 2, 'added again'), null);
    expect(await c.store.write(id1, testFileText(1, 3, 'from C'), readByC)).toEqual({
      ok: false,
      code: 'changed',
      current: testFileText(1, 2, 'added again'),
    });
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 2, 'added again'));
  });

  test('two windows writing two chains: both succeed', async () => {
    const a = new LibraryHost(tempDir(), steady);
    const b = new LibraryHost(tempDir(), steady);
    const [ra, rb] = await Promise.all([
      a.store.write(id1, testFileText(1, 1), null),
      b.store.write(id2, testFileText(2, 2), null),
    ]);
    expect(ra.ok && rb.ok).toBe(true);
    expect(fs.readdirSync(path.join(lib(), 'chains')).sort()).toEqual([
      `${id1}.json`,
      `${id2}.json`,
    ]);
  });

  test('many writers on one chain: each round written once', async () => {
    const hosts = [0, 1, 2, 3].map(() => new LibraryHost(tempDir(), steady));
    await hosts[0].store.write(id1, testFileText(1, 1), null);
    let read = rev(1);
    for (let round = 1; round <= 5; round++) {
      const results = await Promise.all(
        hosts.map((h, i) => h.store.write(id1, testFileText(1, round * 10 + i, `w${i}`), read))
      );
      const won = results.flatMap(r => (r.ok ? [r.revision] : []));
      expect(won).toHaveLength(1);
      read = won[0];
    }
    expect(JSON.parse(fs.readFileSync(chainFile(id1), 'utf8')).revision).toBe(read);
  });
});

describe('the fence at the commit', () => {
  test('a lock lost after the temp file and before the rename: nothing written, busy', async () => {
    const host = new LibraryHost(tempDir(), steady);
    await host.store.write(id1, testFileText(1, 1), null);
    const folder = nodeFolder(lib());
    let tempSeen: string[] = [];
    const stolen: typeof folder = {
      ...folder,
      write: (d, name, text, commit) =>
        folder.write(d, name, text, async () => {
          tempSeen = fs.readdirSync(path.join(lib(), 'chains')).filter(n => n.endsWith('.tmp'));
          // Another window takes the lock over here
          fs.writeFileSync(lockFile(), 'another window');
          if (commit) await commit();
        }),
    };
    const store = new LibraryStore(stolen, fileLock(lib(), steady));
    const e: unknown = await store.write(id1, testFileText(1, 2), rev(1)).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BmHostError);
    expect(e).toMatchObject({ code: 'busy' });
    expect(tempSeen).toHaveLength(1);
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
    // The other window's lock stays
    expect(fs.readFileSync(lockFile(), 'utf8')).toBe('another window');
  });

  test('a lock lost before a move: the file stays, busy', async () => {
    const host = new LibraryHost(tempDir(), steady);
    await host.store.write(id1, testFileText(1, 1), null);
    const folder = nodeFolder(lib());
    const stolen: typeof folder = {
      ...folder,
      move: (from, fromName, to, toName, commit) =>
        folder.move(from, fromName, to, toName, async () => {
          fs.writeFileSync(lockFile(), 'another window');
          if (commit) await commit();
        }),
    };
    const store = new LibraryStore(stolen, fileLock(lib(), steady));
    await expect(
      store.remove(id1, rev(1), removedStamp(Date.UTC(2026, 10, 29)))
    ).rejects.toMatchObject({ code: 'busy' });
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
    expect(fs.readdirSync(path.join(lib(), 'removed'))).toEqual([]);
  });
});
