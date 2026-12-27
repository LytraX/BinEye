/**
 * @jest-environment node
 *
 * BitsMixer's chain library in the extension host (library-host.ts), in a temp folder: the takeover of a dead lock, step by step
 * (library-host-support.ts)
 */
import * as fs from 'node:fs';
import { fileLock, nodeLockFs } from './library-host';
import {
  deadLock,
  steady,
  ageLock,
  gate,
  lib,
  lockFile,
  room,
  steppedFs,
  takeoverFile,
  setUpTempDir,
} from './library-host-support';

setUpTempDir();
jest.setTimeout(30_000);

function triesTakeover(ready: ReturnType<typeof gate>) {
  return {
    ...nodeLockFs,
    async create(file: string, token: string) {
      try {
        await nodeLockFs.create(file, token);
      } catch (error) {
        if (file === takeoverFile()) ready.open();
        throw error;
      }
    },
  };
}

describe('the takeover, step by step', () => {
  test('A, B and C see one dead lock; A takes it over; B and C never remove A’s', async () => {
    deadLock();
    ageLock(lockFile());
    const r = room();
    const seenByAll = gate();
    const aInside = gate();
    const contendersReady = gate();
    let seen = 0;
    let contenders = 0;
    const firstStat = [true, true, true];
    const taker = (i: number) =>
      fileLock(lib(), {
        ...steady,
        fs: steppedFs(async (step, file) => {
          if (step !== 'stat' || file !== lockFile() || !firstStat[i]) return;
          firstStat[i] = false;
          // All three have looked at the dead lock before any goes on; B and C go on only once A
          // holds its own
          if (++seen === 3) seenByAll.open();
          await seenByAll.opened;
          if (i > 0) {
            await aInside.opened;
            if (++contenders === 2) contendersReady.open();
          }
        }),
      })(stillHeld =>
        r.enter('ABC'[i], stillHeld, async () => {
          if (i === 0) {
            aInside.open();
            await contendersReady.opened;
          }
        })
      );
    await Promise.all([0, 1, 2].map(taker));
    expect(r.most).toBe(1);
    expect(r.order[0]).toBe('A');
    expect([...r.order].sort()).toEqual(['A', 'B', 'C']);
    expect(r.lost).toEqual([]);
    expect(fs.readdirSync(lib())).toEqual([]);
  });

  test('a taker stopped between its second look and its removal: nobody gets in meanwhile', async () => {
    // Z holds the lock and stalls without a heartbeat until its lock is stale; T looks at it
    // inside the takeover file and stops; Z ends and releases, and H comes, while T is stopped
    const opts = steady;
    const r = room();
    const zStale = gate();
    const tStopped = gate();
    const goOn = gate();
    const zReleasing = gate();
    const hWaiting = gate();
    let tLooks = 0;
    let zDone = false;
    const z = fileLock(lib(), { ...opts, fs: triesTakeover(zReleasing) })(async stillHeld => {
      r.inside++;
      r.most = Math.max(r.most, r.inside);
      r.order.push('Z');
      ageLock(lockFile());
      zStale.open();
      await tStopped.opened;
      r.inside--;
      return stillHeld();
    }).then(held => {
      zDone = true;
      return held;
    });
    await zStale.opened;
    const t = fileLock(lib(), {
      ...opts,
      fs: steppedFs(async (step, file) => {
        if (step === 'stat' && file === lockFile() && ++tLooks === 2) {
          tStopped.open();
          await goOn.opened;
        }
      }),
    })(stillHeld => r.enter('T', stillHeld));
    await tStopped.opened;
    const h = fileLock(lib(), { ...opts, fs: triesTakeover(hWaiting) })(stillHeld =>
      r.enter('H', stillHeld)
    );
    await Promise.all([zReleasing.opened, hWaiting.opened]);
    // Z's work is over and its release waits for the takeover file; H waits for the lock
    expect(r.order).toEqual(['Z']);
    expect(zDone).toBe(false);
    expect(fs.existsSync(lockFile())).toBe(true);
    goOn.open();
    const [zHeld] = await Promise.all([z, t, h]);
    // Z ended its work before T removed its lock: it still held it then
    expect(zHeld).toBe(true);
    expect(r.most).toBe(1);
    expect(r.order.slice(1).sort()).toEqual(['H', 'T']);
    expect(r.lost).toEqual([]);
    expect(fs.readdirSync(lib())).toEqual([]);
  });

  test('a release while a taker is inside the takeover file: the lock goes, no orphan', async () => {
    deadLock();
    ageLock(lockFile());
    const r = room();
    const aInside = gate();
    const tStopped = gate();
    const goOn = gate();
    const aReleasing = gate();
    const tLooked = gate();
    let tLooks = 0;
    let aReleased = false;
    const fsOfA = {
      ...triesTakeover(aReleasing),
      // A takes the dead lock over only once T has seen it: T would find A's own there, and wait
      // outside the takeover file
      async stat(file: string) {
        const seen = await nodeLockFs.stat(file);
        await tLooked.opened;
        return seen;
      },
    };
    const a = fileLock(lib(), { ...steady, fs: fsOfA })(stillHeld =>
      r.enter('A', stillHeld, async () => {
        aInside.open();
        await tStopped.opened;
      })
    ).then(() => {
      aReleased = true;
    });
    const t = fileLock(lib(), {
      ...steady,
      fs: steppedFs(async (step, file) => {
        if (step !== 'stat' || file !== lockFile()) return;
        tLooks++;
        // T saw the dead lock; it goes on once A holds a lock of its own
        if (tLooks === 1) {
          tLooked.open();
          await aInside.opened;
        }
        // Inside the takeover file, T has looked at A's lock, and stops there
        if (tLooks === 2) {
          tStopped.open();
          await goOn.opened;
        }
      }),
    })(stillHeld => r.enter('T', stillHeld));
    await tStopped.opened;
    await aReleasing.opened;
    // A's work is over; its release waits for T to leave the takeover file
    expect(aReleased).toBe(false);
    expect(fs.existsSync(lockFile())).toBe(true);
    expect(fs.existsSync(takeoverFile())).toBe(true);
    goOn.open();
    await Promise.all([a, t]);
    expect(r.order).toEqual(['A', 'T']);
    expect(r.most).toBe(1);
    expect(r.lost).toEqual([]);
    expect(fs.readdirSync(lib())).toEqual([]);
  });

  test('a taker that dies inside the takeover file: another gets in once that file is stale', async () => {
    deadLock();
    ageLock(lockFile());
    const r = room();
    const opts = steady;
    const died = gate();
    // D makes the takeover file and never comes back (a window killed there)
    void fileLock(lib(), {
      ...opts,
      fs: steppedFs(async (step, file) => {
        if (step === 'create' && file === takeoverFile()) {
          died.open();
          await new Promise<never>(() => undefined);
        }
      }),
    })(stillHeld => r.enter('D', stillHeld));
    await died.opened;
    ageLock(takeoverFile());
    await fileLock(lib(), opts)(stillHeld => r.enter('L', stillHeld));
    expect(r.order).toEqual(['L']);
    expect(r.lost).toEqual([]);
    expect(fs.readdirSync(lib())).toEqual([]);
  });
});
