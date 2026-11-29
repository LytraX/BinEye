/**
 * BitsMixer's chain library in the extension host (VSCODE.md, "The chain library";
 * bitsmixer-chains.md 2.6): `<globalStorage>/bitsmixer/library/`, beside the approvals, read and
 * written with Node's `fs` by the rules of `@shared/tools/bitsmixer/library/store`.
 *
 * - **A write** is `files.ts`'s `writeAtomically`: a temp file in the same folder, written in full,
 *   flushed, renamed over the old one (`renameOver`, which retries the moments Windows refuses).
 *   A move to or from *Removed* is a `renameOver` too.
 * - **The lock**: each VS Code window has its own extension host, so the lock is a file,
 *   `<library>/.lock`, made with `open(..., 'wx')` (it fails while another holds it) and holding
 *   its holder's token. A holder that died leaves it behind, so a lock file older than 10 s is
 *   taken over. Two things keep a live holder's lock from being taken:
 *   - the holder touches the file every 2 s while it holds it, so a live lock is never 10 s old
 *     (a long write, a slow disk);
 *   - a taker moves the old file aside by a rename (of two takers, only one gets it), then checks
 *     that what it moved is the very file it saw stale (its inode and mtime). If it isn't (the
 *     file was replaced, or touched, in between), it puts it back.
 *   A holder that stalls past 10 s anyway (a suspended machine) may lose the lock; it checks it's
 *   still the holder before it commits, and writes nothing otherwise.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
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
        return await fs.promises.readFile(path.join(dirOf(dir), name), 'utf8');
      } catch (e) {
        if (code(e) === 'ENOENT') return null;
        throw e;
      }
    },
    async write(dir, name, text) {
      await fs.promises.mkdir(dirOf(dir), { recursive: true });
      const bytes = Buffer.from(text, 'utf8');
      await writeAtomically(
        path.join(dirOf(dir), name),
        bytes.length,
        write => write(0, bytes),
        testPause(text)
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
    async move(from, fromName, to, toName) {
      await fs.promises.mkdir(dirOf(to), { recursive: true });
      await renameOver(path.join(dirOf(from), fromName), path.join(dirOf(to), toName));
    },
    isTemp: name => name.endsWith('.tmp'),
  };
}

export interface FileLockOptions {
  /** The clock the stale check reads */
  now?: () => number;
  /** The pause between tries */
  wait?: (ms: number) => Promise<void>;
  staleMs?: number;
  refreshMs?: number;
  waitMs?: number;
}

/** The lock file's identity: a file replaced has another inode, one touched another mtime */
async function identity(file: string): Promise<{ ino: bigint; mtimeNs: bigint } | null> {
  try {
    const st = await fs.promises.stat(file, { bigint: true });
    return { ino: st.ino, mtimeNs: st.mtimeNs };
  } catch {
    return null;
  }
}

/**
 * A lock file older than `staleMs` taken over (its holder died holding it): true when the caller
 * should try to make its own at once (taken over, or gone meanwhile)
 */
async function takeOverStale(file: string, at: number, staleMs: number): Promise<boolean> {
  const seen = await identity(file);
  if (!seen) return true;
  if (at - Number(seen.mtimeNs / 1_000_000n) < staleMs) return false;
  // Aside by a rename: of two takers over one dead lock, only one moves it
  const aside = `${file}.${crypto.randomBytes(6).toString('hex')}.stale`;
  try {
    await fs.promises.rename(file, aside);
  } catch (e) {
    // Another taker moved it first (gone), or Windows refused it for a moment: try again
    return code(e) === 'ENOENT';
  }
  const moved = await identity(aside);
  if (moved && moved.ino === seen.ino && moved.mtimeNs === seen.mtimeNs) {
    await fs.promises.rm(aside, { force: true });
    return true;
  }
  // Not the file seen stale: a new holder's lock, or one its holder touched in between. Back in
  // its place, unless a new one is there already (that holder's `stillHeld` then says no)
  await fs.promises.link(aside, file).catch(() => undefined);
  await fs.promises.rm(aside, { force: true });
  return false;
}

/** The library's lock file: held while `fn` runs */
export function fileLock(root: string, opts: FileLockOptions = {}): LibraryLock {
  const now = opts.now ?? Date.now;
  const wait = opts.wait ?? sleep;
  const staleMs = opts.staleMs ?? LOCK_STALE_MS;
  const refreshMs = opts.refreshMs ?? LOCK_REFRESH_MS;
  const waitMs = opts.waitMs ?? LOCK_WAIT_MS;
  const file = path.join(root, '.lock');
  return async fn => {
    await fs.promises.mkdir(root, { recursive: true });
    const token = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
    const started = now();
    for (;;) {
      try {
        const fh = await fs.promises.open(file, 'wx');
        try {
          await fh.writeFile(token, 'utf8');
        } finally {
          await fh.close();
        }
        break;
      } catch (e) {
        if (code(e) !== 'EEXIST' && !momentary(e)) throw e;
      }
      if (await takeOverStale(file, now(), staleMs)) continue;
      if (now() - started > waitMs)
        throw new BmHostError('busy', 'the chain library is locked by another window');
      await wait(LOCK_POLL_MS);
    }
    const stillHeld = async () => (await readLock(file)) === token;
    // The heartbeat: a live holder's lock file never gets old enough to be taken over
    const beat = setInterval(() => {
      void stillHeld().then(mine => {
        if (!mine) return;
        const t = new Date();
        return fs.promises.utimes(file, t, t).catch(() => undefined);
      });
    }, refreshMs);
    try {
      return await fn(stillHeld);
    } finally {
      clearInterval(beat);
      // Only our own: a lock taken over after a stall belongs to its new holder now
      if (await stillHeld()) await fs.promises.rm(file, { force: true });
    }
  };
}

/** The library of `<globalStorage>` */
export class LibraryHost {
  readonly root: string;
  readonly store: LibraryStore;

  constructor(storageDir: string) {
    this.root = path.join(storageDir, 'bitsmixer', 'library');
    this.store = new LibraryStore(nodeFolder(this.root), fileLock(this.root));
  }
}
