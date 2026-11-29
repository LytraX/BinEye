/**
 * BitsMixer's chain library over a folder (bitsmixer-chains.md 2.6; the file is
 * `format/bitsmixer/library.ts`): the checks a write makes under the library's lock, the moves to
 * and from *Removed*, and the operations the page asks a host for. The web runs it in the page
 * over the origin's private file system, VS Code in the extension host over Node's `fs`; the
 * desktop's host has the same rules in C++ (`src-bin/bitsmixer/Library.*`), with the same replies.
 *
 * - **A write** names the revision it read (null: a new chain). Under the lock the host reads the
 *   file again: another revision (or a file gone, or one there already) is `changed`, with the
 *   current text; a file that can't be read is `unreadable`, and is never overwritten. Otherwise
 *   the new text is written whole: a temp file in the same folder, flushed, renamed over the old.
 * - **Remove** moves the file to `removed/<id>.<time>.json` under the same check; **restore** moves
 *   it back while no file of that id is there.
 * - **Open** removes temp files a writer left when it was killed mid-write. Under the lock no
 *   writer is in the middle of one, so every temp file there is a leftover.
 *
 * Plain TypeScript, no app imports: the page and the extension both bundle it.
 */
import {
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
  /** Written whole: a temp file in the same folder, flushed, renamed over the old one */
  write(dir: LibraryDir, name: string, text: string): Promise<void>;
  /** The names in a folder (none when it isn't there yet) */
  list(dir: LibraryDir): Promise<string[]>;
  /** Removed; one that's gone already is fine */
  remove(dir: LibraryDir, name: string): Promise<void>;
  /** Moved, to a name known to be free (checked under the lock) */
  move(from: LibraryDir, fromName: string, to: LibraryDir, toName: string): Promise<void>;
  /** A name a write's temp file has: removed at open */
  isTemp(name: string): boolean;
}

/** Runs `fn` holding the library's lock (every window, tab and process of this host) */
export type LibraryLock = <T>(fn: () => Promise<T>) => Promise<T>;

// ---- the operations and their replies (the same on every host) --------------------------------

export type LibraryOp =
  | { action: 'open' }
  | { action: 'list' }
  | { action: 'read'; id: string }
  | { action: 'write'; id: string; text: string; expect: number | null }
  | { action: 'remove'; id: string; expect: number | null; stamp: string }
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

export type LibraryWriteReply =
  | { ok: true; revision: number }
  | LibraryChanged
  | { ok: false; code: 'unreadable'; current: string }
  | { ok: false; code: 'invalid'; message: string };

export type LibraryRemoveReply =
  | { ok: true; name: string }
  | LibraryChanged
  | { ok: false; code: 'invalid'; message: string };

export type LibraryRestoreReply =
  | { ok: true; id: string }
  | { ok: false; code: 'exists'; current: string }
  | { ok: false; code: 'missing' }
  | { ok: false; code: 'invalid'; message: string };

/** An operation's reply, by its action */
export interface LibraryReplies {
  open: { ok: true; swept: number };
  list: { ok: true; chains: LibraryText[] };
  read: { ok: true; text: string | null };
  write: LibraryWriteReply;
  remove: LibraryRemoveReply;
  restore: LibraryRestoreReply;
  listRemoved: { ok: true; removed: RemovedText[] };
  deleteRemoved: { ok: true } | { ok: false; code: 'invalid'; message: string };
}

export type LibraryReplyOf<A extends LibraryOp['action']> = LibraryReplies[A];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isExpect(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 1);
}

/** An operation whose fields check out (a message from a page); null for anything else */
export function parseLibraryOp(v: unknown): LibraryOp | null {
  if (!isObject(v) || typeof v.action !== 'string') return null;
  const id = typeof v.id === 'string' && libraryIdOfName(libraryFileName(v.id)) !== null;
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
 * The file's revision for a write's check: a number, null when there's no file, or unreadable (a
 * file that isn't a library file, or holds another chain than its name's)
 */
function currentRevision(text: string | null, id: string): number | null | 'unreadable' {
  if (text === null) return null;
  const h = libraryHeader(text);
  return h.ok && h.id === id ? h.revision : 'unreadable';
}

export class LibraryStore {
  constructor(
    private readonly folder: LibraryFolder,
    private readonly lock: LibraryLock
  ) {}

  /** The temp files writers killed mid-write left, removed (at a library open) */
  open(): Promise<LibraryReplies['open']> {
    return this.lock(async () => {
      let swept = 0;
      for (const dir of [LIBRARY_CHAINS_DIR, LIBRARY_REMOVED_DIR] as const) {
        for (const name of await this.folder.list(dir)) {
          if (!this.folder.isTemp(name)) continue;
          await this.folder.remove(dir, name);
          swept++;
        }
      }
      return { ok: true, swept };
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
    return { ok: true, text: await this.folder.read(LIBRARY_CHAINS_DIR, libraryFileName(id)) };
  }

  /**
   * The chain's file written, when it still has the revision the writer read (`expect`; null: no
   * file). The new text's own revision is the next one, and names the same chain.
   */
  write(id: string, text: string, expect: number | null): Promise<LibraryWriteReply> {
    const header = libraryHeader(text);
    if (!header.ok || header.id !== id || header.revision !== (expect ?? 0) + 1)
      return Promise.resolve({
        ok: false,
        code: 'invalid',
        message: header.ok
          ? `a write of ${id} at revision ${expect ?? 0} makes revision ${(expect ?? 0) + 1} of ${id}`
          : header.reason.key,
      });
    const name = libraryFileName(id);
    return this.lock(async () => {
      const current = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      const revision = currentRevision(current, id);
      if (revision === 'unreadable' && current !== null)
        return { ok: false, code: 'unreadable', current };
      if (revision !== expect) return { ok: false, code: 'changed', current };
      await this.folder.write(LIBRARY_CHAINS_DIR, name, text);
      return { ok: true, revision: header.revision };
    });
  }

  /**
   * The chain's file moved to *Removed*, when it still has the revision read (`expect` null: the
   * file couldn't be read, and still can't)
   */
  remove(id: string, expect: number | null, stamp: string): Promise<LibraryRemoveReply> {
    const to = removedName(id, stamp);
    if (stampTime(stamp) === null)
      return Promise.resolve({ ok: false, code: 'invalid', message: `${stamp} isn't a time` });
    const name = libraryFileName(id);
    return this.lock(async () => {
      const current = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      const revision = currentRevision(current, id);
      if (current === null || (revision === 'unreadable' ? expect !== null : revision !== expect))
        return { ok: false, code: 'changed', current };
      if (await this.folder.read(LIBRARY_REMOVED_DIR, to))
        return { ok: false, code: 'invalid', message: `${to} is there already` };
      await this.folder.move(LIBRARY_CHAINS_DIR, name, LIBRARY_REMOVED_DIR, to);
      return { ok: true, name: to };
    });
  }

  /** A removed chain moved back, while the library has no file of its id */
  restore(removed: string): Promise<LibraryRestoreReply> {
    const parsed = parseRemovedName(removed);
    if (!parsed)
      return Promise.resolve({ ok: false, code: 'invalid', message: `${removed} isn't removed` });
    const name = libraryFileName(parsed.id);
    return this.lock(async () => {
      if ((await this.folder.read(LIBRARY_REMOVED_DIR, removed)) === null)
        return { ok: false, code: 'missing' };
      const current = await this.folder.read(LIBRARY_CHAINS_DIR, name);
      if (current !== null) return { ok: false, code: 'exists', current };
      await this.folder.move(LIBRARY_REMOVED_DIR, removed, LIBRARY_CHAINS_DIR, name);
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

  /** A removed chain deleted (its 30 days are over) */
  deleteRemoved(name: string): Promise<LibraryReplies['deleteRemoved']> {
    if (!parseRemovedName(name))
      return Promise.resolve({ ok: false, code: 'invalid', message: `${name} isn't removed` });
    return this.lock(async () => {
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
