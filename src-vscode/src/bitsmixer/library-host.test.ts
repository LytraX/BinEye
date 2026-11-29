/**
 * @jest-environment node
 *
 * BitsMixer's chain library in the extension host (library-host.ts), in a temp folder: the whole
 * write, the lock file, its takeover and heartbeat, and two hosts (two VS Code windows) on one
 * folder
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { removedStamp } from '@shared/format/bitsmixer';
import { rev, testChainId, testFileText } from '@shared/tools/bitsmixer/library/test-support';
import {
  fileLock,
  LibraryHost,
  LOCK_REFRESH_MS,
  LOCK_STALE_MS,
  LOCK_WAIT_MS,
  nodeFolder,
} from './library-host';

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
const lockFile = () => path.join(lib(), '.lock');
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

describe('the folder', () => {
  test('a write: the whole text, no temp file left, under <globalStorage>/bitsmixer/library', async () => {
    const host = new LibraryHost(dir);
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
    expect(await host.store.open()).toEqual({ ok: true, swept: 1, repaired: 0 });
    expect(fs.readdirSync(path.join(lib(), 'chains'))).toEqual([`${id1}.json`]);
    expect(fs.readFileSync(chainFile(id1), 'utf8')).toBe(testFileText(1, 1));
  });

  test('remove and restore move the file', async () => {
    const host = new LibraryHost(dir);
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
    const a = new LibraryHost(dir);
    const b = new LibraryHost(dir);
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
    const a = new LibraryHost(dir);
    const c = new LibraryHost(dir);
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
    const a = new LibraryHost(dir);
    const b = new LibraryHost(dir);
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
    const hosts = [0, 1, 2, 3].map(() => new LibraryHost(dir));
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

/** Runs `n` holders of one lock file at once; how many were ever inside together */
async function contend(
  n: number,
  opts: Parameters<typeof fileLock>[1],
  holdMs: number
): Promise<{ most: number; ran: number }> {
  let inside = 0;
  let most = 0;
  let ran = 0;
  await Promise.all(
    Array.from({ length: n }, () =>
      fileLock(
        lib(),
        opts
      )(async () => {
        inside++;
        most = Math.max(most, inside);
        await sleep(holdMs);
        inside--;
        ran++;
      })
    )
  );
  return { most, ran };
}

describe('the lock file', () => {
  test('held while the work runs; a second holder waits for it', async () => {
    const lock = fileLock(lib());
    const order: string[] = [];
    let release!: () => void;
    const first = lock(async () => {
      order.push('first in');
      expect(fs.existsSync(lockFile())).toBe(true);
      await new Promise<void>(resolve => (release = resolve));
      order.push('first out');
    });
    await sleep(20);
    const second = lock(() => {
      order.push('second');
      return Promise.resolve();
    });
    await sleep(120);
    expect(order).toEqual(['first in']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first in', 'first out', 'second']);
    expect(fs.existsSync(lockFile())).toBe(false);
  });

  test('a dead holder’s lock file is taken over after 10 s, not before', async () => {
    fs.mkdirSync(lib(), { recursive: true });
    fs.writeFileSync(lockFile(), 'a window that was killed');
    const born = fs.statSync(lockFile()).mtimeMs;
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
    expect(fs.existsSync(lockFile())).toBe(false);
    expect(fs.readdirSync(lib()).filter(n => n.endsWith('.stale'))).toEqual([]);
  });

  test('two takers at once over one dead lock: only one is ever inside', async () => {
    for (let round = 0; round < 20; round++) {
      fs.mkdirSync(lib(), { recursive: true });
      fs.writeFileSync(lockFile(), 'dead');
      const old = new Date(Date.now() - 60_000);
      fs.utimesSync(lockFile(), old, old);
      const r = await contend(6, { wait: () => sleep(1) }, 15);
      expect(r).toEqual({ most: 1, ran: 6 });
      expect(fs.existsSync(lockFile())).toBe(false);
    }
  }, 60_000);

  test('a holder that keeps its lock past the stale age: nobody else gets in', async () => {
    // 300 ms is "stale" here; the holder holds 1.5 s, touching the file every 50 ms
    const opts = { staleMs: 300, refreshMs: 50, wait: () => sleep(5) };
    let inside = 0;
    let most = 0;
    const enter = async (ms: number) => {
      inside++;
      most = Math.max(most, inside);
      await sleep(ms);
      inside--;
    };
    const holder = fileLock(lib(), opts)(() => enter(1500));
    await sleep(30);
    const others = Promise.all([0, 1, 2].map(() => fileLock(lib(), opts)(() => enter(10))));
    await Promise.all([holder, others]);
    expect(most).toBe(1);
    expect(LOCK_REFRESH_MS * 3).toBeLessThan(LOCK_STALE_MS);
  });

  test('a holder that stalls without its heartbeat loses the lock, and commits nothing', async () => {
    const host = new LibraryHost(dir);
    await host.store.write(id1, testFileText(1, 1), null);
    // A stalled holder: its lock file is old, and another takes it over
    const opts = { staleMs: 200, refreshMs: 60_000, wait: () => sleep(5) };
    const stalled = fileLock(
      lib(),
      opts
    )(async stillHeld => {
      await sleep(400);
      return stillHeld();
    });
    await sleep(250);
    const other = await fileLock(lib(), opts)(stillHeld => stillHeld());
    expect(other).toBe(true);
    expect(await stalled).toBe(false);
  });

  test('a live holder past the wait: busy, and its lock kept', async () => {
    fs.mkdirSync(lib(), { recursive: true });
    fs.writeFileSync(lockFile(), 'alive');
    let now = Date.now();
    const lock = fileLock(lib(), {
      now: () => now,
      wait: ms => {
        now += ms * 100;
        // The holder is alive: its file is fresh at every look
        fs.utimesSync(lockFile(), new Date(now), new Date(now));
        return Promise.resolve();
      },
    });
    await expect(lock(() => Promise.resolve())).rejects.toMatchObject({ code: 'busy' });
    expect(fs.readFileSync(lockFile(), 'utf8')).toBe('alive');
    expect(LOCK_WAIT_MS).toBeGreaterThan(LOCK_STALE_MS);
  });
});
