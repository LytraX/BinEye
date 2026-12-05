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
  type LockFs,
} from './library-host';
import { id1, lib, lockFile, steady, tempDir, setUpTempDir } from './library-host-support';

setUpTempDir();

describe('the lock file', () => {
  test('held while the work runs; a second holder waits for it', async () => {
    const order: string[] = [];
    let enter!: () => void;
    let release!: () => void;
    let wait!: () => void;
    const entered = new Promise<void>(resolve => (enter = resolve));
    const released = new Promise<void>(resolve => (release = resolve));
    const waiting = new Promise<void>(resolve => (wait = resolve));
    const first = fileLock(
      lib(),
      steady
    )(async () => {
      order.push('first in');
      expect(fs.existsSync(lockFile())).toBe(true);
      enter();
      await released;
      order.push('first out');
    });
    await Promise.race([entered, first]);
    const second = fileLock(lib(), {
      ...steady,
      wait: () => {
        wait();
        return released;
      },
    })(() => {
      order.push('second');
      return Promise.resolve();
    });
    try {
      await Promise.race([waiting, second]);
      expect(order).toEqual(['first in']);
    } finally {
      release();
    }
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
    // 300 ms is "stale" here; the holder holds 1.5 s, touching the file every 50 ms. Time is a
    // clock of the test's own: every wait moves it, the heartbeat fires from it, and the lock
    // files (in memory) are stamped with it, so a loaded machine's timers can't decide the result
    let now = 0;
    const timers: { every: number; next: number; fn: () => void }[] = [];
    const advance = (ms: number) => {
      const end = now + ms;
      for (;;) {
        const due = timers.filter(t => t.next <= end).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        now = due.next;
        due.next += due.every;
        due.fn();
      }
      now = end;
    };
    const files = new Map<string, { text: string; ino: bigint; mtimeNs: bigint }>();
    let inodes = 0n;
    const stamp = () => BigInt(now) * 1_000_000n;
    const memoryFs: LockFs = {
      create: (file, text) => {
        if (files.has(file))
          return Promise.reject(Object.assign(new Error('EEXIST'), { code: 'EEXIST' }));
        files.set(file, { text, ino: ++inodes, mtimeNs: stamp() });
        return Promise.resolve();
      },
      read: file => Promise.resolve(files.get(file)?.text ?? null),
      stat: file => {
        const f = files.get(file);
        return Promise.resolve(f ? { ino: f.ino, mtimeNs: f.mtimeNs } : null);
      },
      touch: file => {
        const f = files.get(file);
        if (f) f.mtimeNs = stamp();
        return Promise.resolve();
      },
      remove: file => {
        files.delete(file);
        return Promise.resolve();
      },
    };
    let beats = 0;
    const opts = {
      staleMs: 300,
      refreshMs: 50,
      now: () => now,
      fs: memoryFs,
      // A wait moves the clock, then lets the other holders run
      wait: async (ms: number) => {
        advance(ms);
        await new Promise(resolve => setImmediate(resolve));
      },
      every: (ms: number, fn: () => void) => {
        const timer = {
          every: ms,
          next: now + ms,
          fn: () => {
            beats++;
            fn();
          },
        };
        timers.push(timer);
        return () => void timers.splice(timers.indexOf(timer), 1);
      },
    };
    let inside = 0;
    let most = 0;
    const order: string[] = [];
    const enter = async (who: string, ms: number) => {
      inside++;
      most = Math.max(most, inside);
      order.push(who);
      // Held a little at a time, so the others try all along
      for (let held = 0; held < ms; held += 10) await opts.wait(10);
      inside--;
    };
    const holder = fileLock(lib(), opts)(() => enter('holder', 1500));
    // The others start once the holder is inside (its folder made, its lock file created), so
    // they find its lock whatever the machine's speed
    while (order.length === 0) await new Promise(resolve => setImmediate(resolve));
    await opts.wait(30);
    const others = Promise.all(
      [0, 1, 2].map(k => fileLock(lib(), opts)(() => enter(`other ${k}`, 10)))
    );
    await Promise.all([holder, others]);
    expect(most).toBe(1);
    expect(order[0]).toBe('holder');
    expect(order).toHaveLength(4);
    // The holder's heartbeat ran all through its 1.5 s
    expect(beats).toBeGreaterThanOrEqual(1500 / 50 - 1);
    expect(LOCK_REFRESH_MS * 3).toBeLessThan(LOCK_STALE_MS);
  });

  test('a holder that stalls without its heartbeat loses the lock, and commits nothing', async () => {
    const host = new LibraryHost(tempDir());
    await host.store.write(id1, testFileText(1, 1), null);
    // No real time: a clock moved by hand, waits that only move it, and no heartbeat at all
    let now = 0;
    const opts = {
      staleMs: 200,
      now: () => now,
      wait: (ms: number) => {
        now += ms;
        return Promise.resolve();
      },
      every: () => () => undefined,
    };
    // A stalled holder: inside its lock until the test lets it go
    let entered!: () => void;
    let resume!: () => void;
    const inside = new Promise<void>(resolve => (entered = resolve));
    const stalledUntil = new Promise<void>(resolve => (resume = resolve));
    const stalled = fileLock(
      lib(),
      opts
    )(async stillHeld => {
      entered();
      await stalledUntil;
      return stillHeld();
    });
    await inside;
    // Its lock file exactly stale: another takes it over
    now = Number(fs.statSync(lockFile(), { bigint: true }).mtimeNs / 1_000_000n) + opts.staleMs;
    const other = await fileLock(lib(), opts)(stillHeld => stillHeld());
    expect(other).toBe(true);
    resume();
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
