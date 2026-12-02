/**
 * @jest-environment node
 *
 * BitsMixer's chain library in the extension host (library-host.ts), in a temp folder: the lock file, held, stale and awaited, and the acquire loop
 * (library-host-support.ts)
 */
import * as fs from 'node:fs';
import { testFileText } from '@shared/tools/bitsmixer/library/test-support';
import {
  fileLock,
  LibraryHost,
  LOCK_REFRESH_MS,
  LOCK_STALE_MS,
  LOCK_WAIT_MS,
} from './library-host';
import { id1, lib, lockFile, sleep, tempDir, setUpTempDir } from './library-host-support';

setUpTempDir();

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
    const waits: { age: number; dead: boolean }[] = [];
    const lock = fileLock(lib(), {
      now: () => now,
      wait: ms => {
        const dead = fs.existsSync(lockFile()) && fs.readFileSync(lockFile(), 'utf8').length > 0;
        waits.push({ age: now - born, dead });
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
    // The dead lock was there at every wait before it was 10 s old, and removed after
    expect(waits.filter(w => w.dead).every(w => w.age < LOCK_STALE_MS)).toBe(true);
    expect(waits.filter(w => !w.dead).every(w => w.age >= LOCK_STALE_MS)).toBe(true);
    expect(waits.some(w => !w.dead)).toBe(true);
    expect(now - born).toBeGreaterThanOrEqual(LOCK_STALE_MS);
    expect(fs.existsSync(lockFile())).toBe(false);
    expect(fs.readdirSync(lib())).toEqual([]);
  });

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
    const host = new LibraryHost(tempDir());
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

describe('the acquire loop', () => {
  test.each([
    ['nothing to look at', () => Promise.resolve(null)],
    ['a stale file that stays', () => Promise.resolve({ ino: 1n, mtimeNs: 0n })],
  ])(
    'a lock file being deleted (Windows refuses it for a moment; %s): every pass waits, then busy',
    async (_what, stat) => {
      let now = 0;
      let creates = 0;
      let waits = 0;
      const refused = Object.assign(new Error('EPERM'), { code: 'EPERM' });
      const lock = fileLock(lib(), {
        now: () => now,
        wait: ms => {
          waits++;
          now += ms;
          return Promise.resolve();
        },
        fs: {
          create: () => {
            creates++;
            return Promise.reject(refused);
          },
          read: () => Promise.resolve(null),
          stat,
          touch: () => Promise.resolve(),
          remove: () => Promise.resolve(),
        },
      });
      await expect(lock(() => Promise.resolve())).rejects.toMatchObject({ code: 'busy' });
      // A wait between every two tries, of the lock or the takeover file, until the deadline
      expect(waits).toBeGreaterThan(100);
      expect(creates).toBeLessThanOrEqual(2 * waits + 2);
      expect(now).toBeGreaterThanOrEqual(LOCK_WAIT_MS);
      expect(now).toBeLessThan(LOCK_WAIT_MS + 1000);
    }
  );
});
