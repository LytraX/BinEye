/**
 * BitsMixer's chain library in the extension host (VSCODE.md, "The chain library";
 * bitsmixer-chains.md 2.6): `<globalStorage>/bitsmixer/library/`, beside the approvals, read and
 * written with Node's `fs` by the rules of `@shared/tools/bitsmixer/library/store`.
 *
 * - **A write** is `files.ts`'s `writeAtomically`: a temp file in the same folder, written in full,
 *   flushed, renamed over the old one (`renameOver`, which retries the moments Windows refuses).
 *   A move to or from *Removed* is a `renameOver` too. Each asks the lock whether it's still held
 *   as its last step before the file changes.
 * - **The lock**: each VS Code window has its own extension host, so the lock is a file,
 *   `<library>/.lock`, made by an exclusive create and holding its holder's token; a dead holder's
 *   lock file is taken over after 10 s (`fileLock`).
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { libraryTextOf } from '@shared/format/bitsmixer/library';
import {
  LibraryLockLost,
  LibraryStore,
  type LibraryDir,
  type LibraryFolder,
  type LibraryLock,
} from '@shared/tools/bitsmixer/library/store';
import { BmHostError } from './channel';
import { renameOver, writeAtomically } from './files';

/** A lock file this old is a dead holder's, and is taken over */
export const LOCK_STALE_MS = 10_000;
/** A holder touches its lock file this often: well inside LOCK_STALE_MS */
export const LOCK_REFRESH_MS = 2_000;
/** A wait for the lock past this fails (`busy`) */
export const LOCK_WAIT_MS = 30_000;
/** A takeover file this old is a dead taker's: the steps inside it take milliseconds */
export const LOCK_TAKEOVER_STALE_MS = 5_000;
const LOCK_POLL_MS = 50;

function code(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException)?.code;
}

/**
 * Windows refuses a file whose last name is going (deleted while another process still has it
 * open: "delete pending") with EPERM or EACCES, and a file in use with EBUSY, for a moment: the
 * lock file is then as good as there, and another try comes
 */
function momentary(e: unknown): boolean {
  const c = code(e);
  return c === 'EPERM' || c === 'EACCES' || c === 'EBUSY';
}

/** The lock file's text; null when there's none. A momentary refusal is tried again */
async function readLock(file: string): Promise<string | null> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.promises.readFile(file, 'utf8');
    } catch (e) {
      if (!momentary(e) || attempt >= 10) return null;
      await sleep(10);
    }
  }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** esbuild's define: true only in a test build (BM_LIBRARY_TEST_HOOKS=1), never a shipped one */
declare const BM_LIBRARY_TEST_HOOKS: boolean | undefined;

/**
 * A test build's pause between a write's temp file and its rename, so a window can be killed
 * while it holds the lock: BINEYE_BM_LIBRARY_WRITE_DELAY_MS, for a text that holds "(test pause)".
 * Undefined in a shipped build, where writes have no seam at all.
 */
function testPause(text: string): (() => Promise<void>) | undefined {
  if (typeof BM_LIBRARY_TEST_HOOKS === 'undefined' || !BM_LIBRARY_TEST_HOOKS) return undefined;
  const ms = Number(process.env.BINEYE_BM_LIBRARY_WRITE_DELAY_MS) || 0;
  return ms > 0 && text.includes('(test pause)') ? () => sleep(ms) : undefined;
}

/** The library's folders on disk */
export function nodeFolder(root: string): LibraryFolder {
  const dirOf = (dir: LibraryDir) => path.join(root, dir);
  return {
    async read(dir, name) {
      try {
        return libraryTextOf(await fs.promises.readFile(path.join(dirOf(dir), name)));
      } catch (e) {
        if (code(e) === 'ENOENT') return null;
        throw e;
      }
    },
    async write(dir, name, text, commit) {
      await fs.promises.mkdir(dirOf(dir), { recursive: true });
      const bytes = Buffer.from(text, 'utf8');
      const pause = testPause(text);
      await writeAtomically(
        path.join(dirOf(dir), name),
        bytes.length,
        write => write(0, bytes),
        async () => {
          if (pause) await pause();
          if (commit) await commit();
        }
      );
    },
    async list(dir) {
      try {
        return await fs.promises.readdir(dirOf(dir));
      } catch (e) {
        if (code(e) === 'ENOENT') return [];
        throw e;
      }
    },
    async remove(dir, name) {
      await fs.promises.rm(path.join(dirOf(dir), name), { force: true });
    },
    async move(from, fromName, to, toName, commit) {
      await fs.promises.mkdir(dirOf(to), { recursive: true });
      if (commit) await commit();
      await renameOver(path.join(dirOf(from), fromName), path.join(dirOf(to), toName));
    },
    isTemp: name => name.endsWith('.tmp'),
  };
}

/** A lock file's identity: a file made again has another inode, one touched another mtime */
export interface LockStat {
  ino: bigint;
  mtimeNs: bigint;
}

/**
 * The file steps the lock takes, one call each. Node's `fs` in the extension; a test passes its own
 * to stop a taker between two steps and replay an interleaving.
 */
export interface LockFs {
  /** Makes `file` holding `text`, only if there's none: EEXIST when there is */
  create(file: string, text: string): Promise<void>;
  /** The file's text; null when there's none */
  read(file: string): Promise<string | null>;
  /** null when there's none, or Windows refuses it for a moment */
  stat(file: string): Promise<LockStat | null>;
  /** Its mtime set to now */
  touch(file: string): Promise<void>;
  /** Removed; one that's gone already is fine */
  remove(file: string): Promise<void>;
}

export const nodeLockFs: LockFs = {
  async create(file, text) {
    // 'wx' is O_CREAT | O_EXCL on POSIX and CREATE_NEW on Windows: of any number of callers,
    // exactly one makes the file, and the others get EEXIST (or, on Windows, a momentary refusal)
    const fh = await fs.promises.open(file, 'wx');
    try {
      await fh.writeFile(text, 'utf8');
    } catch (e) {
      await fh.close().catch(() => undefined);
      await fs.promises.rm(file, { force: true }).catch(() => undefined);
      throw e;
    }
    await fh.close();
  },
  read: readLock,
  async stat(file) {
    try {
      const st = await fs.promises.stat(file, { bigint: true });
      return { ino: st.ino, mtimeNs: st.mtimeNs };
    } catch {
      return null;
    }
  },
  async touch(file) {
    const t = new Date();
    await fs.promises.utimes(file, t, t);
  },
  async remove(file) {
    await fs.promises.rm(file, { force: true });
  },
};

export interface FileLockOptions {
  /** The clock the stale checks and the wait's deadline read */
  now?: () => number;
  /** The pause between tries */
  wait?: (ms: number) => Promise<void>;
  /** The file steps (Node's `fs` by default) */
  fs?: LockFs;
  staleMs?: number;
  refreshMs?: number;
  waitMs?: number;
  takeoverStaleMs?: number;
  /**
   * The holder's heartbeat: `fn` called every `ms` until the returned stop is called
   * (`setInterval` by default). A test drives it on its own clock
   */
  every?: (ms: number, fn: () => void) => () => void;
}

const sameFile = (a: LockStat, b: LockStat) => a.ino === b.ino && a.mtimeNs === b.mtimeNs;

/**
 * The library's lock file: held while `fn` runs.
 *
 * - **Holding** is making `.lock` with an exclusive create (`LockFs.create`): one caller makes it,
 *   the others wait and try again. Its text is the holder's token; `stillHeld` reads it back.
 * - **The heartbeat**: the holder touches `.lock` every `refreshMs` while it holds it, so a live
 *   holder's lock is never `staleMs` old (a long write, a slow disk), and no taker removes it.
 * - **A dead holder's lock** (older than `staleMs`) is removed by a taker, which then tries to make
 *   its own like anyone else. A removal goes by name, and a name can be removed and made again
 *   between a look at it and its removal; so every removal of `.lock`, a takeover's and a
 *   release's, happens inside a second exclusive file, `.lock.takeover`, one at a time. While a
 *   taker is inside it, nobody else removes `.lock`, so no new `.lock` can be made either: the file
 *   the taker looked at is the file it removes.
 * - **The second look**: a taker sees the lock stale before it has the takeover file, and looks
 *   again inside it. It removes `.lock` only when that is the same file (inode and mtime) and still
 *   stale: another taker may have replaced it meanwhile, or its holder touched it.
 * - **The takeover file's own age**: a taker that dies inside it leaves it behind, so one older
 *   than `takeoverStaleMs` (long against the few steps inside) is removed. That removal has no
 *   file around it: two takers inside at once needs a takeover file left stale and two takers
 *   removing it within the moment between one's look and its removal; even then, each removes
 *   `.lock` only after its own second look.
 * - **No renames**: two renames of one file to two names can both succeed on Windows, and a rename
 *   moves whatever has the name at that moment. An exclusive create behaves the same on Windows
 *   and POSIX.
 * - **The release** removes `.lock` inside the takeover file, and only while it holds this
 *   holder's token. Only an exclusive create makes a `.lock`, and its maker then holds it, so a
 *   release can't leave a lock file that nobody holds.
 * - **A holder that stalls past `staleMs`** (a suspended machine, an event loop blocked so long the
 *   heartbeat can't run) may lose its lock. The store asks `stillHeld` as the last step before a
 *   file changes, and a lost lock writes nothing (`busy`).
 * - **Windows' momentary refusals** (a lock file being deleted while another process has it open)
 *   are another try: every pass of the loop waits and checks the deadline, whatever failed.
 */
export function fileLock(root: string, opts: FileLockOptions = {}): LibraryLock {
  const now = opts.now ?? Date.now;
  const wait = opts.wait ?? sleep;
  const lfs = opts.fs ?? nodeLockFs;
  const staleMs = opts.staleMs ?? LOCK_STALE_MS;
  const refreshMs = opts.refreshMs ?? LOCK_REFRESH_MS;
  const waitMs = opts.waitMs ?? LOCK_WAIT_MS;
  const takeoverStaleMs = opts.takeoverStaleMs ?? LOCK_TAKEOVER_STALE_MS;
  const every =
    opts.every ??
    ((ms: number, fn: () => void) => {
      const timer = setInterval(fn, ms);
      return () => clearInterval(timer);
    });
  const file = path.join(root, '.lock');
  const takeoverFile = `${file}.takeover`;
  const isStale = (st: LockStat, ms: number) => now() - Number(st.mtimeNs / 1_000_000n) >= ms;

  /** `name` made holding `token`: false when another has it (or Windows refused for a moment) */
  async function tryCreate(name: string, token: string): Promise<boolean> {
    try {
      await lfs.create(name, token);
      return true;
    } catch (e) {
      if (code(e) === 'EEXIST' || momentary(e)) return false;
      throw e;
    }
  }

  /** `fn` run inside the takeover file; false when that couldn't be had by `deadline` */
  async function insideTakeover(
    token: string,
    deadline: number,
    fn: () => Promise<void>
  ): Promise<boolean> {
    for (;;) {
      if (await tryCreate(takeoverFile, token)) break;
      const seen = await lfs.stat(takeoverFile);
      // A taker died inside it
      if (seen && isStale(seen, takeoverStaleMs)) await lfs.remove(takeoverFile);
      if (now() >= deadline) return false;
      await wait(LOCK_POLL_MS);
    }
    try {
      await fn();
    } finally {
      if ((await lfs.read(takeoverFile)) === token) await lfs.remove(takeoverFile);
    }
    return true;
  }

  return async fn => {
    await fs.promises.mkdir(root, { recursive: true });
    const token = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    const deadline = now() + waitMs;
    for (;;) {
      if (await tryCreate(file, token)) break;
      const seen = await lfs.stat(file);
      if (seen && isStale(seen, staleMs)) {
        await insideTakeover(token, deadline, async () => {
          const again = await lfs.stat(file);
          if (again && sameFile(again, seen) && isStale(again, staleMs)) await lfs.remove(file);
        });
      }
      if (now() >= deadline)
        throw new BmHostError('busy', 'the chain library is locked by another window');
      await wait(LOCK_POLL_MS);
    }
    const stillHeld = async () => (await lfs.read(file)) === token;
    let beating: Promise<void> = Promise.resolve();
    const stopBeating = every(refreshMs, () => {
      beating = (async () => {
        if (await stillHeld()) await lfs.touch(file);
      })().catch(() => undefined);
    });
    try {
      return await fn(stillHeld);
    } catch (e) {
      if (e instanceof LibraryLockLost) throw new BmHostError('busy', e.message);
      throw e;
    } finally {
      stopBeating();
      await beating;
      // A release that can't have the takeover file in time leaves its lock to go stale
      await insideTakeover(token, now() + 2 * takeoverStaleMs, async () => {
        if (await stillHeld()) await lfs.remove(file);
      }).catch(() => undefined);
    }
  };
}

/** The library of `<globalStorage>` */
export class LibraryHost {
  readonly root: string;
  readonly store: LibraryStore;

  constructor(storageDir: string, lockOptions?: FileLockOptions) {
    this.root = path.join(storageDir, 'bitsmixer', 'library');
    this.store = new LibraryStore(nodeFolder(this.root), fileLock(this.root, lockOptions));
  }
}
