/**
 * BitsMixer's chain library in the extension host (VSCODE.md, "The chain library";
 * bitsmixer-chains.md 2.6): `<globalStorage>/bitsmixer/library/`, beside the approvals, read and
 * written with Node's `fs` by the rules of `@shared/tools/bitsmixer/library/store`.
 *
 * - **A write**: a temp file in the same folder (`<name>.<random>.tmp`), flushed (`fsync`), renamed
 *   over the old one.
 * - **The lock**: each VS Code window has its own extension host, so the lock is a file,
 *   `<library>/.lock`, made with `open(..., 'wx')` (it fails while another holds it) and removed
 *   at the end. A holder that died leaves it behind: a lock file older than 10 s is taken over.
 *   A write holds it for milliseconds, so a live holder never gets that old.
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

/** A lock file this old is a dead holder's, and is taken over */
export const LOCK_STALE_MS = 10_000;
/** A wait for the lock past this fails (`busy`) */
export const LOCK_WAIT_MS = 30_000;
const LOCK_POLL_MS = 50;

function code(e: unknown): string | undefined {
  return (e as NodeJS.ErrnoException)?.code;
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** esbuild's define: true only in a test build (BM_LIBRARY_TEST_HOOKS=1), never a shipped one */
declare const BM_LIBRARY_TEST_HOOKS: boolean | undefined;

/**
 * A test build's pause in the middle of a write (half the temp file written and flushed), so a
 * window can be killed there: BINEYE_BM_LIBRARY_WRITE_DELAY_MS, for a text that holds
 * "(test pause)" (the other windows' writes go on as usual)
 */
function testPause(text: string): Promise<void> {
  if (typeof BM_LIBRARY_TEST_HOOKS === 'undefined' || !BM_LIBRARY_TEST_HOOKS)
    return Promise.resolve();
  const ms = Number(process.env.BINEYE_BM_LIBRARY_WRITE_DELAY_MS) || 0;
  return ms > 0 && text.includes('(test pause)') ? sleep(ms) : Promise.resolve();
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
      const target = path.join(dirOf(dir), name);
      const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      const fh = await fs.promises.open(tmp, 'wx');
      try {
        // Bytes, so the halves never cut a character in two
        const bytes = Buffer.from(text, 'utf8');
        const half = bytes.length >> 1;
        await fh.write(bytes, 0, half);
        await fh.sync();
        await testPause(text);
        await fh.write(bytes, half, bytes.length - half);
        await fh.sync();
      } finally {
        await fh.close();
      }
      // A reader that doesn't share deleting (a virus scanner) makes Windows refuse the rename for
      // a moment
      for (let attempt = 0; ; attempt++) {
        try {
          await fs.promises.rename(tmp, target);
          return;
        } catch (e) {
          if (attempt >= 10 || (code(e) !== 'EPERM' && code(e) !== 'EBUSY')) {
            await fs.promises.rm(tmp, { force: true });
            throw e;
          }
          await sleep(20);
        }
      }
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
      await fs.promises.rename(path.join(dirOf(from), fromName), path.join(dirOf(to), toName));
    },
    isTemp: name => name.endsWith('.tmp'),
  };
}

/**
 * The library's lock file: held while `fn` runs. `now` and `wait` are the clock and the pause
 * between tries (the tests' own).
 */
export function fileLock(
  root: string,
  opts: { now?: () => number; wait?: (ms: number) => Promise<void> } = {}
): LibraryLock {
  const now = opts.now ?? Date.now;
  const wait = opts.wait ?? sleep;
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
        if (code(e) !== 'EEXIST') throw e;
      }
      if (await takeOverStale(file, now())) continue;
      if (now() - started > LOCK_WAIT_MS)
        throw new BmHostError('busy', 'the chain library is locked by another window');
      await wait(LOCK_POLL_MS);
    }
    try {
      return await fn();
    } finally {
      // Only our own: a holder that was taken over for being slow mustn't remove the next one's
      const held = await fs.promises.readFile(file, 'utf8').catch(() => null);
      if (held === token) await fs.promises.rm(file, { force: true });
    }
  };
}

/** A lock file older than LOCK_STALE_MS removed (its holder died holding it): true when it was */
async function takeOverStale(file: string, at: number): Promise<boolean> {
  let stat: fs.Stats;
  let holder: string;
  try {
    stat = await fs.promises.stat(file);
    holder = await fs.promises.readFile(file, 'utf8');
  } catch {
    return true; // released meanwhile: try again at once
  }
  if (at - stat.mtimeMs < LOCK_STALE_MS) return false;
  // The same holder still: two windows taking over at once remove one dead lock, not a new one
  const again = await fs.promises.readFile(file, 'utf8').catch(() => null);
  if (again === holder) await fs.promises.rm(file, { force: true });
  return true;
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
