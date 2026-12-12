import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileLock, nodeLockFs, type LockFs } from './library-host';
import { testChainId } from '@shared/tools/bitsmixer/library/test-support';

export const id1 = testChainId(1);
export const id2 = testChainId(2);

let dir: string;

/** A temp folder for each test, the library's global storage */
export function setUpTempDir(): void {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-library-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

export const tempDir = () => dir;
export const lib = () => path.join(dir, 'bitsmixer', 'library');
export const chainFile = (id: string) => path.join(lib(), 'chains', `${id}.json`);
export const lockFile = () => path.join(lib(), '.lock');
export const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Runs `n` holders of one lock file at once; how many were ever inside together */
export async function contend(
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

export type LockStep = keyof LockFs;

/** Node's lock steps, with `after` run once each step is done (a test stops a taker there) */
export function steppedFs(after: (step: LockStep, file: string) => Promise<void> | void): LockFs {
  const wrap =
    <A extends unknown[], R>(step: LockStep, f: (file: string, ...rest: A) => Promise<R>) =>
    async (file: string, ...rest: A): Promise<R> => {
      const r = await f(file, ...rest);
      await after(step, file);
      return r;
    };
  return {
    create: wrap('create', (file, text: string) => nodeLockFs.create(file, text)),
    read: wrap('read', file => nodeLockFs.read(file)),
    stat: wrap('stat', file => nodeLockFs.stat(file)),
    touch: wrap('touch', file => nodeLockFs.touch(file)),
    remove: wrap('remove', file => nodeLockFs.remove(file)),
  };
}

export function gate(): { opened: Promise<void>; open: () => void } {
  let open!: () => void;
  const opened = new Promise<void>(resolve => (open = resolve));
  return { opened, open };
}

/** A lock file a killed window left, a minute old */
export function deadLock(): void {
  fs.mkdirSync(lib(), { recursive: true });
  fs.writeFileSync(lockFile(), 'a window that was killed');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lockFile(), old, old);
}

/** Who is inside the lock, how many at most at once, and who lost its lock while inside */
export function room() {
  const r = {
    inside: 0,
    most: 0,
    order: [] as string[],
    lost: [] as string[],
    async enter(name: string, stillHeld: () => Promise<boolean>, during?: () => Promise<void>) {
      r.inside++;
      r.most = Math.max(r.most, r.inside);
      r.order.push(name);
      if (during) await during();
      if (!(await stillHeld())) r.lost.push(name);
      r.inside--;
    },
  };
  return r;
}

export const takeoverFile = () => `${lockFile()}.takeover`;
export const fast = { wait: () => sleep(2) };

/** Use real files and explicit ageing, independent of how fast the scheduler runs us. */
export const steady = {
  now: () => 60_000,
  wait: () => new Promise<void>(resolve => setImmediate(resolve)),
  every: () => () => undefined,
};

export function ageLock(file: string): void {
  fs.utimesSync(file, 0, 0);
}
