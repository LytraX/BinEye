/**
 * The web's chain library (bitsmixer-chains.md 2.6; WEB.md, "The chain library"): the origin's
 * private file system, `bitsmixer/library/` beside the working copies' `bitsmixer/docs/`.
 *
 * - **A write** goes through `createWritable()`: the browser writes a swap file in the same folder
 *   and puts it in the file's place when the stream closes, so a tab closed or crashed mid-write
 *   leaves the old file as it was. Its leftover swap file (`.crswap` in Chromium) goes at the next
 *   library open, under the lock.
 * - **The lock** is a Web Lock, `bm-library`, around each write's check and write, for every tab
 *   and worker of the origin.
 * - **The news**: a `BroadcastChannel`, `bm-library`, tells the other tabs at each change; they
 *   read the library again at once.
 * - **Persistent storage**: at this page's first write it asks the browser to keep the origin's
 *   storage (`navigator.storage.persist()`); `persistAnswerOf()` is what the browser said.
 */
import { libraryTextOf } from '@shared/format/bitsmixer/library';
import {
  LibraryStore,
  type LibraryDir,
  type LibraryFolder,
  type LibraryLock,
  type LibraryOp,
  type LibraryReplies,
} from '@shared/tools/bitsmixer/library/store';
import type { LibraryBackend } from './library';

export const LIBRARY_LOCK = 'bm-library';
export const LIBRARY_CHANNEL = 'bm-library';

type Dir = FileSystemDirectoryHandle & {
  keys(): AsyncIterable<string>;
};
interface Writable {
  write(data: string | ArrayBuffer): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}
type MovableFile = FileSystemFileHandle & {
  move?(dir: FileSystemDirectoryHandle, name: string): Promise<void>;
  createWritable(o?: { keepExistingData: boolean }): Promise<Writable>;
};

async function libraryDir(dir: LibraryDir, create: boolean): Promise<Dir | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const bm = await root.getDirectoryHandle('bitsmixer', { create });
    const lib = await bm.getDirectoryHandle('library', { create });
    return (await lib.getDirectoryHandle(dir, { create })) as Dir;
  } catch (error) {
    if ((error as Error).name === 'NotFoundError') return null;
    throw error;
  }
}

function notFound(error: unknown): boolean {
  return (error as Error).name === 'NotFoundError';
}

/** Written whole by a swap file; `commit` runs just before the close puts it in the file's place */
async function writeWhole(
  dir: LibraryDir,
  name: string,
  data: string | ArrayBuffer,
  commit?: () => Promise<void>
): Promise<void> {
  const d = (await libraryDir(dir, true)) as Dir;
  const handle = (await d.getFileHandle(name, { create: true })) as MovableFile;
  const w = await handle.createWritable({ keepExistingData: false });
  try {
    await w.write(data);
    if (commit) await commit();
    await w.close();
  } catch (error) {
    await w.abort().catch(() => undefined);
    throw error;
  }
}

/** The library's folders in the origin's private file system */
export const opfsFolder: LibraryFolder = {
  async read(dir, name) {
    const d = await libraryDir(dir, false);
    if (!d) return null;
    try {
      const file = await (await d.getFileHandle(name)).getFile();
      return libraryTextOf(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  },
  write(dir, name, text, commit) {
    return writeWhole(dir, name, text, commit);
  },
  async list(dir) {
    const d = await libraryDir(dir, false);
    if (!d) return [];
    const names: string[] = [];
    for await (const name of d.keys()) names.push(name);
    return names;
  },
  async remove(dir, name) {
    const d = await libraryDir(dir, false);
    try {
      await d?.removeEntry(name);
    } catch (error) {
      if (!notFound(error)) throw error;
    }
  },
  async move(from, fromName, to, toName, commit) {
    const src = (await libraryDir(from, true)) as Dir;
    const dst = (await libraryDir(to, true)) as Dir;
    const handle = (await src.getFileHandle(fromName)) as MovableFile;
    if (commit) await commit();
    if (handle.move) {
      await handle.move(dst, toName);
      return;
    }
    // No move() (an older browser): a copy, then the original removed. The store does this under
    // the lock; a tab closed between the two leaves one write's file in both folders, which the
    // next open puts right (store.ts, "Open")
    await writeWhole(to, toName, await (await handle.getFile()).arrayBuffer());
    await src.removeEntry(fromName);
  },
  isTemp: name => name.endsWith('.crswap') || name.endsWith('.tmp'),
};

// A Web Lock is the browser's: nobody takes it over while its holder lives
const held = () => Promise.resolve(true);
const webLock: LibraryLock = fn =>
  navigator.locks.request(LIBRARY_LOCK, () => fn(held)) as unknown as ReturnType<typeof fn>;

let persistAnswer: { persisted: boolean; asked: boolean } | null = null;

/** What `navigator.storage.persist()` answered at this page's first write (`asked` false: the
 * storage was persistent already); null before it */
export function persistAnswerOf(): { persisted: boolean; asked: boolean } | null {
  return persistAnswer;
}

/** The tabs' news: a `BroadcastChannel` (the tests give their own) */
export interface LibraryChannel {
  postMessage(message: unknown): void;
  onmessage: ((ev: MessageEvent) => void) | null;
}

export interface WebLibraryOptions {
  folder?: LibraryFolder;
  lock?: LibraryLock;
  channel?: () => LibraryChannel | null;
  storage?: Pick<StorageManager, 'persist' | 'persisted'> | null;
  /** The clock a removed file's 30 days are counted by */
  now?: () => number;
}

export function webLibraryBackend(options: WebLibraryOptions = {}): LibraryBackend {
  const store = new LibraryStore(options.folder ?? opfsFolder, options.lock ?? webLock, {
    now: options.now,
  });
  const makeChannel =
    options.channel ??
    (() =>
      typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(LIBRARY_CHANNEL));
  let channel: LibraryChannel | null = null;
  const listeners = new Set<() => void>();
  const ensureChannel = (): LibraryChannel | null => {
    if (channel) return channel;
    channel = makeChannel();
    if (channel)
      channel.onmessage = () => {
        for (const fn of [...listeners]) fn();
      };
    return channel;
  };
  return {
    host: 'web',
    run<A extends LibraryOp>(op: A): Promise<LibraryReplies[A['action']]> {
      return store.run(op) as Promise<LibraryReplies[A['action']]>;
    },
    subscribe(fn) {
      ensureChannel();
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    announce() {
      ensureChannel()?.postMessage({ changed: true });
    },
    async firstWrite() {
      const storage =
        options.storage === undefined
          ? (navigator.storage as StorageManager | undefined)
          : options.storage;
      if (!storage?.persist) return;
      try {
        if (await storage.persisted()) {
          persistAnswer = { persisted: true, asked: false };
          return;
        }
        persistAnswer = { persisted: await storage.persist(), asked: true };
      } catch {
        persistAnswer = { persisted: false, asked: true };
      }
    },
  };
}
