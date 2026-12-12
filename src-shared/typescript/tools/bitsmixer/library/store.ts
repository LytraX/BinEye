/**
 * BitsMixer's chain library over a folder (bitsmixer-chains.md 2.6; the file is
 * `format/bitsmixer/library.ts`): the checks a write makes under the library's lock, the moves to
 * and from *Removed*, and the operations the page asks a host for. The web runs it in the page
 * over the origin's private file system, VS Code in the extension host over Node's `fs`; the
 * desktop's host has the same rules in C++ (`src-bin/bitsmixer/Library.*`), with the same replies.
 *
 * - **A write** names the revision token it read (null: the chain must not exist). Under the lock
 *   the host reads the file again: another token (or a file gone, or one there already) is
 *   `changed`, with the current text; a file that can't be read is `unreadable`, and is never
 *   overwritten. Otherwise the new text, with a token of its own, is written whole: a temp file in
 *   the same folder, flushed, renamed over the old.
 * - **Remove** moves the file to `removed/<id>.<time>.json` under the same check; **restore** moves
 *   it back while no file of that id is there. **A removed file is deleted** only when its name's
 *   time is 30 days old by the host's own clock, whoever asks.
 * - **Open** removes temp files a writer left when it was killed mid-write, and puts right a chain
 *   a move left in both folders (a host whose move is a copy and a delete, killed between them):
 *   the same revision token in both is one write's file twice, so the `chains/` copy stays and the
 *   `removed/` one goes. Under the lock no writer is in the middle of either.
 * - **As the last step before a file changes** (a write's rename, a move, a removal), the store
 *   asks the lock whether it's still held: a lock that can be taken over (VS Code's lock file) may
 *   have been, after a long stall, and then nothing is changed (`LibraryLockLost`).
 *
 * Plain TypeScript, no app imports: the page and the extension both bundle it.
 */
import {
  isLibraryChainId,
  isRemovedExpired,
  isRevision,
  LIBRARY_CHAINS_DIR,
  LIBRARY_REMOVED_DIR,
  libraryFileName,
  libraryHeader,
  libraryIdOfName,
  parseRemovedName,
  removedName,
  stampTime,
} from '../../../format/bitsmixer/library';

export type LibraryDir = typeof LIBRARY_CHAINS_DIR | typeof LIBRARY_REMOVED_DIR;

/** A host's folder: `chains/` and `removed/` under the library's own */
export interface LibraryFolder {
  /** A file's text; null when there's none */
  read(dir: LibraryDir, name: string): Promise<string | null>;
  /**
   * Written whole: a temp file in the same folder, flushed, renamed over the old one. `commit`
   * runs as the last step before the file changes (before the rename); a throw there changes
   * nothing
   */
  write(dir: LibraryDir, name: string, text: string, commit?: () => Promise<void>): Promise<void>;
  /** The names in a folder (none when it isn't there yet) */
  list(dir: LibraryDir): Promise<string[]>;
  /** Removed; one that's gone already is fine */
  remove(dir: LibraryDir, name: string): Promise<void>;
  /** Moved, to a name known to be free (checked under the lock); `commit` runs just before */
  move(
    from: LibraryDir,
    fromName: string,
    to: LibraryDir,
    toName: string,
    commit?: () => Promise<void>
  ): Promise<void>;
  /** A name a write's temp file has: removed at open */
  isTemp(name: string): boolean;
}

/**
 * Runs `fn` holding the library's lock (every window, tab and process of this host). `stillHeld`
 * says whether the lock is still this holder's: always, for a lock nobody can take over
 */
export type LibraryLock = <T>(fn: (stillHeld: () => Promise<boolean>) => Promise<T>) => Promise<T>;

/** The lock was taken over while this holder stalled: nothing was committed */
export class LibraryLockLost extends Error {
  readonly code = 'busy';
  constructor() {
    super('the chain library lock was taken over while this window held it; nothing was written');
  }
}

// ---- the operations and their replies (the same on every host) --------------------------------

export type LibraryOp =
  | { action: 'open' }
  | { action: 'list' }
  | { action: 'read'; id: string }
  | { action: 'write'; id: string; text: string; expect: string | null }
  | { action: 'remove'; id: string; expect: string | null; stamp: string }
  | { action: 'restore'; name: string }
  | { action: 'listRemoved' }
  | { action: 'deleteRemoved'; name: string };

export interface LibraryText {
  id: string;
  text: string;
}

export interface RemovedText {
  name: string;
  text: string;
}

/** Another window changed the file since it was read: what's there now (null: no file) */
export interface LibraryChanged {
  ok: false;
  code: 'changed';
  current: string | null;
}

export interface LibraryInvalid {
  ok: false;
  code: 'invalid';
  message: string;
}

export type LibraryWriteReply =
  | { ok: true; revision: string }
  | LibraryChanged
  | { ok: false; code: 'unreadable'; current: string }
  | LibraryInvalid;

export type LibraryRemoveReply = { ok: true; name: string } | LibraryChanged | LibraryInvalid;

export type LibraryRestoreReply =
  | { ok: true; id: string }
  | { ok: false; code: 'exists'; current: string }
  | { ok: false; code: 'missing' }
  | LibraryInvalid;

/** An operation's reply, by its action */
export interface LibraryReplies {
  open: { ok: true; swept: number; repaired: number };
  list: { ok: true; chains: LibraryText[] };
  read: { ok: true; text: string | null } | LibraryInvalid;
  write: LibraryWriteReply;
  remove: LibraryRemoveReply;
  restore: LibraryRestoreReply;
  listRemoved: { ok: true; removed: RemovedText[] };
  /** `young`: its 30 days aren't over by the host's clock, and it stays */
  deleteRemoved: { ok: true } | { ok: false; code: 'young' } | LibraryInvalid;
}

export type LibraryReplyOf<A extends LibraryOp['action']> = LibraryReplies[A];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isExpect(v: unknown): v is string | null {
  return v === null || isRevision(v);
}

/** An operation whose fields check out (a message from a page); null for anything else */
export function parseLibraryOp(v: unknown): LibraryOp | null {
  if (!isObject(v) || typeof v.action !== 'string') return null;
  const id = typeof v.id === 'string' && isLibraryChainId(v.id);
  const removed = typeof v.name === 'string' && parseRemovedName(v.name) !== null;
  switch (v.action) {
    case 'open':
    case 'list':
    case 'listRemoved':
      return { action: v.action };
    case 'read':
      return id ? { action: 'read', id: v.id as string } : null;
    case 'write':
      return id && typeof v.text === 'string' && isExpect(v.expect)
        ? { action: 'write', id: v.id as string, text: v.text, expect: v.expect }
        : null;
    case 'remove':
      return id && isExpect(v.expect) && typeof v.stamp === 'string' && stampTime(v.stamp) !== null
        ? { action: 'remove', id: v.id as string, expect: v.expect, stamp: v.stamp }
        : null;
    case 'restore':
    case 'deleteRemoved':
      return removed ? { action: v.action, name: v.name as string } : null;
    default:
      return null;
  }
}

// ---- the store -----------------------------------------------------------------------------------

/**
 * The file's revision for a write's check: its token, null when there's no file, or unreadable (a
 * file that isn't a library file, or holds another chain than its name's)
 */
function currentRevision(text: string | null, id: string): string | null | 'unreadable' {
  if (text === null) return null;
  const h = libraryHeader(text);
  return h.ok && h.id === id ? h.revision : 'unreadable';
}

function invalid(message: string): LibraryInvalid {
  return { ok: false, code: 'invalid', message };
}

const notAnId = (id: unknown) => invalid(`${String(id)} isn't a library chain's id`);

export interface LibraryStoreOptions {
  /** The host's clock (a removed file's 30 days) */
  now?: () => number;
}

export class LibraryStore {
  private readonly now: () => number;

  constructor(
    private readonly folder: LibraryFolder,
    private readonly lock: LibraryLock,
    options: LibraryStoreOptions = {}
  ) {
    this.now = options.now ?? Date.now;
  }

  /** Commits only while the lock is still this holder's */
  private static async fence(stillHeld: () => Promise<boolean>): Promise<void> {
    if (!(await stillHeld())) throw new LibraryLockLost();
  }

  /**
   * At a library open: the temp files writers killed mid-write left, removed; a chain a killed
   * move left in both folders, put right
   */
  open(): Promise<LibraryReplies['open']> {
    return this.lock(async stillHeld => {
      let swept = 0;
      let repaired = 0;
      for (const dir of [LIBRARY_CHAINS_DIR, LIBRARY_REMOVED_DIR] as const) {
        for (const name of await this.folder.list(dir)) {
          if (!this.folder.isTemp(name)) continue;
          await LibraryStore.fence(stillHeld);
          await this.folder.remove(dir, name);
          swept++;
        }
      }
      for (const name of await this.folder.list(LIBRARY_REMOVED_DIR)) {
        const parsed = parseRemovedName(name);
        if (!parsed) continue;
        const live = await this.folder.read(LIBRARY_CHAINS_DIR, libraryFileName(parsed.id));
        const gone = await this.folder.read(LIBRARY_REMOVED_DIR, name);
        if (live === null || gone === null) continue;
        const a = libraryHeader(live);
        const b = libraryHeader(gone);
        // One write's token in both folders: one file twice. A chain removed and added again has
        // a token of its own, and both of its files stay
        if (!a.ok || !b.ok || a.revision !== b.revision) continue;
        await LibraryStore.fence(stillHeld);
        await this.folder.remove(LIBRARY_REMOVED_DIR, name);
        repaired++;
      }
      return { ok: true, swept, repaired };
    });
  }

  /** Every chain's file (a file renamed over is read whole, old or new: no lock needed) */
  async list(): Promise<LibraryReplies['list']> {
    const chains: LibraryText[] = [];
    for (const name of (await this.folder.list(LIBRARY_CHAINS_DIR)).sort()) {
      const id = libraryIdOfName(name);
      if (!id) continue;
      const text = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      if (text !== null) chains.push({ id, text });
    }
    return { ok: true, chains };
  }

  async read(id: string): Promise<LibraryReplies['read']> {
    if (!isLibraryChainId(id)) return notAnId(id);
    return { ok: true, text: await this.folder.read(LIBRARY_CHAINS_DIR, libraryFileName(id)) };
  }

  /**
   * The chain's file written, when it still has the token the writer read (`expect`; null: no
   * file). The new text names the same chain, with a token of its own.
   */
  write(id: string, text: string, expect: string | null): Promise<LibraryWriteReply> {
    if (!isLibraryChainId(id)) return Promise.resolve(notAnId(id));
    if (!isExpect(expect)) return Promise.resolve(invalid(`${String(expect)} isn't a revision`));
    const header = libraryHeader(text);
    if (!header.ok) return Promise.resolve(invalid(header.reason.key));
    if (header.id !== id) return Promise.resolve(invalid(`the text holds ${header.id}, not ${id}`));
    if (header.revision === expect)
      return Promise.resolve(invalid('a write makes a revision token of its own'));
    const name = libraryFileName(id);
    return this.lock(async stillHeld => {
      const current = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      const revision = currentRevision(current, id);
      if (revision === 'unreadable' && current !== null)
        return { ok: false, code: 'unreadable', current };
      if (revision !== expect) return { ok: false, code: 'changed', current };
      await this.folder.write(LIBRARY_CHAINS_DIR, name, text, () => LibraryStore.fence(stillHeld));
      return { ok: true, revision: header.revision };
    });
  }

  /**
   * The chain's file moved to *Removed*, when it still has the token read (`expect` null: the
   * file couldn't be read, and still can't)
   */
  remove(id: string, expect: string | null, stamp: string): Promise<LibraryRemoveReply> {
    if (!isLibraryChainId(id)) return Promise.resolve(notAnId(id));
    if (!isExpect(expect)) return Promise.resolve(invalid(`${String(expect)} isn't a revision`));
    if (stampTime(stamp) === null) return Promise.resolve(invalid(`${stamp} isn't a time`));
    const to = removedName(id, stamp);
    const name = libraryFileName(id);
    return this.lock(async stillHeld => {
      const current = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      const revision = currentRevision(current, id);
      if (current === null || (revision === 'unreadable' ? expect !== null : revision !== expect))
        return { ok: false, code: 'changed', current };
      if ((await this.folder.read(LIBRARY_REMOVED_DIR, to)) !== null)
        return invalid(`${to} is there already`);
      await this.folder.move(LIBRARY_CHAINS_DIR, name, LIBRARY_REMOVED_DIR, to, () =>
        LibraryStore.fence(stillHeld)
      );
      return { ok: true, name: to };
    });
  }

  /** A removed chain moved back, while the library has no file of its id */
  restore(removed: string): Promise<LibraryRestoreReply> {
    const parsed = parseRemovedName(removed);
    if (!parsed) return Promise.resolve(invalid(`${removed} isn't removed`));
    const name = libraryFileName(parsed.id);
    return this.lock(async stillHeld => {
      if ((await this.folder.read(LIBRARY_REMOVED_DIR, removed)) === null)
        return { ok: false, code: 'missing' };
      const current = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      if (current !== null) return { ok: false, code: 'exists', current };
      await this.folder.move(LIBRARY_REMOVED_DIR, removed, LIBRARY_CHAINS_DIR, name, () =>
        LibraryStore.fence(stillHeld)
      );
      return { ok: true, id: parsed.id };
    });
  }

  async listRemoved(): Promise<LibraryReplies['listRemoved']> {
    const removed: RemovedText[] = [];
    for (const name of (await this.folder.list(LIBRARY_REMOVED_DIR)).sort()) {
      if (!parseRemovedName(name)) continue;
      const text = await this.folder.read(LIBRARY_REMOVED_DIR, name);
      if (text !== null) removed.push({ name, text });
    }
    return { ok: true, removed };
  }

  /** A removed chain deleted, when its 30 days are over by this host's clock (`young` before) */
  deleteRemoved(name: string): Promise<LibraryReplies['deleteRemoved']> {
    const parsed = parseRemovedName(name);
    if (!parsed) return Promise.resolve(invalid(`${name} isn't removed`));
    if (!isRemovedExpired(parsed.time, this.now()))
      return Promise.resolve({ ok: false, code: 'young' });
    return this.lock(async stillHeld => {
      await LibraryStore.fence(stillHeld);
      await this.folder.remove(LIBRARY_REMOVED_DIR, name);
      return { ok: true };
    });
  }

  /** An operation from a page, answered */
  run(op: LibraryOp): Promise<LibraryReplies[LibraryOp['action']]> {
    switch (op.action) {
      case 'open':
        return this.open();
      case 'list':
        return this.list();
      case 'read':
        return this.read(op.id);
      case 'write':
        return this.write(op.id, op.text, op.expect);
      case 'remove':
        return this.remove(op.id, op.expect, op.stamp);
      case 'restore':
        return this.restore(op.name);
      case 'listRemoved':
        return this.listRemoved();
      case 'deleteRemoved':
        return this.deleteRemoved(op.name);
    }
  }
}

/** Whether an operation changes the library (the other windows are told) */
export function changesLibrary(op: LibraryOp, reply: { ok: boolean }): boolean {
  return (
    reply.ok &&
    (op.action === 'write' ||
      op.action === 'remove' ||
      op.action === 'restore' ||
      op.action === 'deleteRemoved')
  );
}
