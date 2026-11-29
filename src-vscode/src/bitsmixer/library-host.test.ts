/**
 * @jest-environment node
 *
 * BitsMixer's chain library in the extension host (library-host.ts), in a temp folder: the whole
 * write, the lock file and its takeover, and two hosts (two VS Code windows) on one folder
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { removedStamp } from '@shared/format/bitsmixer';
import { testChainId, testFileText } from '@shared/tools/bitsmixer/library/test-support';
import { fileLock, LibraryHost, LOCK_STALE_MS, LOCK_WAIT_MS, nodeFolder } from './library-host';

const id1 = testChainId(1);
const id2 = testChainId(2);

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-library-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const lib = () => path.join(dir, 'bitsmixer', 'library');
const chainFile = (id: string) => path.join(lib(), 'chains', `${id}.json`);

describe('the folder', () => {
  test('a write: the whole text, no temp file left, under <globalStorage>/bitsmixer/library', async () => {
    const host = new LibraryHost(dir);
    expect(host.root).toBe(lib());
    expect(await host.store.write(id1, testFileText(1, 1), null)).toEqual({
      ok: true,
      revision: 1,
    });
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
    // The lock file went with the write
    expect(fs.existsSync(path.join(lib(), '.lock'))).toBe(false);
  });

  test('a text of any characters is written as it is', async () => {
    const folder = nodeFolder(lib());
    const text = `{"name":"${'\u{1F600}αβγ'.repeat(50)}"}`;
    await folder.write('chains', `${id1}.json`, text);
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(text);
  });

  test('a list before anything was written: empty, nothing made', async () => {
    const host = new LibraryHost(dir);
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
    const host = new LibraryHost(dir);
    await host.store.write(id1, testFileText(1, 1), null);
    fs.writeFileSync(`${chainFile(id1)}.0a1b2c3d4e5f.tmp`, '{"tool":"bitsmixer-libr');
    expect(await host.store.open()).toEqual({ ok: true, swept: 1 });
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
  });

  test('remove and restore move the file', async () => {
    const host = new LibraryHost(dir);
    await host.store.write(id1, testFileText(1, 1), null);
    const stamp = removedStamp(Date.UTC(2026, 10, 29));
    const r = await host.store.remove(id1, 1, stamp);
    expect(r).toEqual({ ok: true, name: `${id1}.${stamp}.json` });
    expect(fs.readdirSync(path.join(lib(), 'removed'))).toEqual([`${id1}.${stamp}.json`]);
    expect(fs.existsSync(chainFile(id1))).toBe(false);
    expect(await host.store.restore(`${id1}.${stamp}.json`)).toEqual({ ok: true, id: id1 });
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
  });
});

describe('two windows (two extension hosts on one folder)', () => {
  test('two writes to one chain: one wins, the other gets changed since read', async () => {
    const a = new LibraryHost(dir);
    const b = new LibraryHost(dir);
    await a.store.write(id1, testFileText(1, 1), null);
    const results = await Promise.all([
      a.store.write(id1, testFileText(1, 2, 'from a'), 1),
      b.store.write(id1, testFileText(1, 2, 'from b'), 1),
    ]);
    const won = results.filter(r => r.ok);
    const lost = results.filter(r => !r.ok);
    expect(won).toHaveLength(1);
    expect(lost).toEqual([
      { ok: false, code: 'changed', current: fs.readFileSync(chainFile(id1), 'utf8') },
    ]);
  });

  test('two windows writing two chains: both succeed', async () => {
    const a = new LibraryHost(dir);
    const b = new LibraryHost(dir);
    const [ra, rb] = await Promise.all([
      a.store.write(id1, testFileText(1, 1), null),
      b.store.write(id2, testFileText(2, 1), null),
    ]);
    expect(ra.ok && rb.ok).toBe(true);
    expect(fs.readdirSync(path.join(lib(), 'chains')).sort()).toEqual([
      `${id1}.json`,
      `${id2}.json`,
    ]);
  });

  test('many writers on one chain: each revision written once, in order', async () => {
    const hosts = [0, 1, 2, 3].map(() => new LibraryHost(dir));
    await hosts[0].store.write(id1, testFileText(1, 1), null);
    for (let round = 1; round <= 5; round++) {
      const results = await Promise.all(
        hosts.map((h, i) => h.store.write(id1, testFileText(1, round + 1, `w${i}`), round))
      );
      expect(results.filter(r => r.ok)).toHaveLength(1);
    }
    expect(JSON.parse(fs.readFileSync(chainFile(id1), 'utf8')).revision).toBe(6);
  });
});

describe('the lock file', () => {
  test('held while the work runs; a second holder waits for it', async () => {
    const lock = fileLock(lib());
    const order: string[] = [];
    let release!: () => void;
    const first = lock(async () => {
      order.push('first in');
      expect(fs.existsSync(path.join(lib(), '.lock'))).toBe(true);
      await new Promise<void>(resolve => (release = resolve));
      order.push('first out');
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    const second = lock(() => {
      order.push('second');
      return Promise.resolve();
    });
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(order).toEqual(['first in']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first in', 'first out', 'second']);
    expect(fs.existsSync(path.join(lib(), '.lock'))).toBe(false);
  });

  test('a dead holder’s lock file is taken over after 10 s, not before', async () => {
    fs.mkdirSync(lib(), { recursive: true });
    const lockFile = path.join(lib(), '.lock');
    fs.writeFileSync(lockFile, 'a window that was killed');
    const born = fs.statSync(lockFile).mtimeMs;
    let now = born;
    const waits: number[] = [];
    const lock = fileLock(lib(), {
      now: () => now,
      wait: ms => {
        waits.push(now - born);
        now += ms * 20; // a second a try
        return Promise.resolve();
      },
    });
    let ran = false;
    await lock(() => {
      ran = true;
      return Promise.resolve();
    });
    expect(ran).toBe(true);
    // Every wait was before the lock file was 10 s old; the take over came after
    expect(Math.max(...waits)).toBeLessThan(LOCK_STALE_MS);
    expect(now - born).toBeGreaterThanOrEqual(LOCK_STALE_MS);
    expect(fs.existsSync(lockFile)).toBe(false);
  });

  test('a live holder past the wait: busy, and its lock kept', async () => {
    fs.mkdirSync(lib(), { recursive: true });
    const lockFile = path.join(lib(), '.lock');
    fs.writeFileSync(lockFile, 'alive');
    let now = Date.now();
    const lock = fileLock(lib(), {
      now: () => now,
      wait: ms => {
        now += ms * 100;
        // The holder is alive: its file is fresh at every look
        fs.utimesSync(lockFile, new Date(now), new Date(now));
        return Promise.resolve();
      },
    });
    await expect(lock(() => Promise.resolve())).rejects.toMatchObject({ code: 'busy' });
    expect(fs.readFileSync(lockFile, 'utf8')).toBe('alive');
    expect(LOCK_WAIT_MS).toBeGreaterThan(LOCK_STALE_MS);
  });
});
