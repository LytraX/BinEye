/**
 * The chain library as the page sees it (bitsmixer-chains.md 2.6): one API over each host's
 * storage. The host's part is a `LibraryBackend` (desktop-library.ts, web-library.ts,
 * vscode-library.ts); this part reads the files through the format's checks, makes each write's
 * text, deletes the removed chains past their 30 days at the library's first open, and says when
 * the library changed, here or elsewhere.
 *
 * - **A write names the revision token it read** (null for a chain the library doesn't have),
 *   and makes a token of its own (`newRevision()`). Another
 *   window's write in between makes it `changed`, with what the library holds now; the question
 *   to the user is the caller's.
 * - **A file that can't be read** is an entry with its words (`ok: false`), and is never written
 *   over: a write to it is `unreadable`.
 * - **The change event**: `here` after this page's own change, `elsewhere` when the library was
 *   read again (news from another tab or window, or this window shown again) and differs from
 *   what this page read last.
 */
import {
  isRemovedExpired,
  LIBRARY_REMOVED_MS,
  libraryFileText,
  newRevision,
  parseRemovedName,
  readLibraryFile,
  removedStamp,
  type ChainDoc,
  type ChainNotice,
  type LibraryNotice,
} from '@shared/format/bitsmixer';
import type { LibraryOp, LibraryReplies } from '@shared/tools/bitsmixer/library/store';

/** A host's library: the operations, and the news of changes made elsewhere */
export interface LibraryBackend {
  readonly host: 'desktop' | 'web' | 'vscode';
  run<A extends LibraryOp>(op: A): Promise<LibraryReplies[A['action']]>;
  /** `fn` runs when the library may have changed elsewhere; the unsubscribe */
  subscribe(fn: () => void): () => void;
  /** This page changed the library: the others are told, where the host tells them */
  announce(): void;
  /** Before this page's first write (the web asks for persistent storage) */
  firstWrite?(): Promise<void>;
  /** The library is read again before every write (the desktop: no news between windows) */
  readonly rereadBeforeWrite?: boolean;
}

export type LibraryEntry =
  | {
      id: string;
      ok: true;
      revision: string;
      chain: ChainDoc;
      uses: ChainDoc[];
      /** The stored hash didn't match the definition (edited by hand): read with the right one */
      changedOutside?: ChainNotice;
    }
  | { id: string; ok: false; revision?: string; reason: LibraryNotice };

export type ReadableEntry = Extract<LibraryEntry, { ok: true }>;

export interface RemovedEntry {
  /** The file's name in `removed/`: what `restore` takes */
  name: string;
  id: string;
  removedAt: number;
  /** When the next library open deletes it */
  deleteAt: number;
  entry: LibraryEntry;
}

export type WriteResult =
  | { ok: true; entry: ReadableEntry }
  | { ok: false; code: 'changed'; current: LibraryEntry | null }
  | { ok: false; code: 'unreadable'; current: LibraryEntry }
  | { ok: false; code: 'invalid'; reason: LibraryNotice | string };

export type RemoveResult =
  | { ok: true; name: string }
  | { ok: false; code: 'changed'; current: LibraryEntry | null }
  | { ok: false; code: 'invalid'; reason: string };

export type RestoreResult =
  | { ok: true; entry: LibraryEntry }
  | { ok: false; code: 'exists'; current: LibraryEntry }
  | { ok: false; code: 'missing' }
  | { ok: false; code: 'invalid'; reason: string };

export interface LibraryChange {
  from: 'here' | 'elsewhere';
}

/** A file's text as an entry: readable, or its words */
export function entryOf(id: string, text: string): LibraryEntry {
  const r = readLibraryFile(text, id);
  if (r.ok)
    return {
      id,
      ok: true,
      revision: r.revision,
      chain: r.chain,
      uses: r.uses,
      ...(r.changedOutside ? { changedOutside: r.changedOutside } : {}),
    };
  return {
    id,
    ok: false,
    ...(r.revision === undefined ? {} : { revision: r.revision }),
    reason: r.reason,
  };
}

export class Library {
  private opened: Promise<void> | null = null;
  /** What this page read last: each chain's id and revision, and the removed files' names */
  private seen: string | null = null;
  private readonly listeners = new Set<(c: LibraryChange) => void>();
  private wrote = false;
  private refreshing: Promise<boolean> = Promise.resolve(false);
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly backend: LibraryBackend,
    private readonly now: () => number = Date.now
  ) {}

  get host(): LibraryBackend['host'] {
    return this.backend.host;
  }

  /**
   * The library's open, once per page: leftover temp files go, and the removed chains past 30 days
   * (the host checks each one's age by its own clock, and keeps a younger one)
   */
  private open(): Promise<void> {
    this.opened ??= (async () => {
      await this.backend.run({ action: 'open' });
      const { removed } = await this.backend.run({ action: 'listRemoved' });
      const now = this.now();
      for (const { name } of removed) {
        const parsed = parseRemovedName(name);
        if (parsed && isRemovedExpired(parsed.time, now))
          await this.backend.run({ action: 'deleteRemoved', name });
      }
    })().catch((error: unknown) => {
      this.opened = null;
      throw error;
    });
    return this.opened;
  }

  /** Every chain in the library, readable or not, by id */
  async list(): Promise<LibraryEntry[]> {
    await this.open();
    const { chains } = await this.backend.run({ action: 'list' });
    const entries = chains.map(c => entryOf(c.id, c.text));
    const { removed } = await this.backend.run({ action: 'listRemoved' });
    this.seen = fingerprint(
      entries,
      removed.map(r => r.name)
    );
    return entries;
  }

  /** One chain; null when the library doesn't have it */
  async read(id: string): Promise<LibraryEntry | null> {
    await this.open();
    const r = await this.backend.run({ action: 'read', id });
    if (!r.ok) throw new Error(r.message);
    return r.text === null ? null : entryOf(id, r.text);
  }

  /**
   * The chain written whole (`chain` with its card, and the chains it uses), when the library's
   * file still has `revision` (what this page read; null when the library didn't have it)
   */
  async write(
    id: string,
    content: { chain: ChainDoc; uses: readonly ChainDoc[] },
    revision: string | null
  ): Promise<WriteResult> {
    const text = libraryFileText({ revision: newRevision(), ...content });
    const check = readLibraryFile(text, id);
    if (!check.ok) return { ok: false, code: 'invalid', reason: check.reason };
    await this.open();
    if (!this.wrote) {
      this.wrote = true;
      await this.backend.firstWrite?.();
    }
    if (this.backend.rereadBeforeWrite) await this.refresh();
    const r = await this.backend.run({ action: 'write', id, text, expect: revision });
    if (r.ok) {
      await this.changed();
      return { ok: true, entry: entryOf(id, text) as ReadableEntry };
    }
    if (r.code === 'invalid') return { ok: false, code: 'invalid', reason: r.message };
    if (r.code === 'unreadable')
      return { ok: false, code: 'unreadable', current: entryOf(id, r.current) };
    return {
      ok: false,
      code: 'changed',
      current: r.current === null ? null : entryOf(id, r.current),
    };
  }

  /** The chain moved to *Removed* (30 days), when its file still has `revision` (null: it can't be
   * read) */
  async remove(id: string, revision: string | null): Promise<RemoveResult> {
    await this.open();
    if (this.backend.rereadBeforeWrite) await this.refresh();
    const r = await this.backend.run({
      action: 'remove',
      id,
      expect: revision,
      stamp: removedStamp(this.now()),
    });
    if (r.ok) {
      await this.changed();
      return r;
    }
    if (r.code === 'invalid') return { ok: false, code: 'invalid', reason: r.message };
    return {
      ok: false,
      code: 'changed',
      current: r.current === null ? null : entryOf(id, r.current),
    };
  }

  /** A removed chain back in the library, while the library has no chain of its id */
  async restore(name: string): Promise<RestoreResult> {
    await this.open();
    const r = await this.backend.run({ action: 'restore', name });
    if (r.ok) {
      await this.changed();
      const entry = await this.read(r.id);
      return entry ? { ok: true, entry } : { ok: false, code: 'missing' };
    }
    if (r.code === 'exists') {
      const id = parseRemovedName(name)?.id ?? '';
      return { ok: false, code: 'exists', current: entryOf(id, r.current) };
    }
    if (r.code === 'invalid') return { ok: false, code: 'invalid', reason: r.message };
    return r;
  }

  /** The removed chains, newest first, with when each goes */
  async listRemoved(): Promise<RemovedEntry[]> {
    await this.open();
    const { removed } = await this.backend.run({ action: 'listRemoved' });
    return removed
      .flatMap(({ name, text }) => {
        const parsed = parseRemovedName(name);
        if (!parsed) return [];
        return [
          {
            name,
            id: parsed.id,
            removedAt: parsed.time,
            deleteAt: parsed.time + LIBRARY_REMOVED_MS,
            entry: entryOf(parsed.id, text),
          },
        ];
      })
      .sort((a, b) => b.removedAt - a.removedAt);
  }

  /** `fn` runs at each change; the unsubscribe. The host's news is listened to while any
   * listener is there */
  onChange(fn: (c: LibraryChange) => void): () => void {
    this.listeners.add(fn);
    this.unsubscribe ??= this.backend.subscribe(() => void this.refresh());
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0 && this.unsubscribe) {
        this.unsubscribe();
        this.unsubscribe = null;
      }
    };
  }

  /** The library read again: true, and `elsewhere` said, when it differs from what was read last */
  refresh(): Promise<boolean> {
    this.refreshing = this.refreshing.then(
      () => this.reread(true),
      () => this.reread(true)
    );
    return this.refreshing;
  }

  private async reread(tell: boolean): Promise<boolean> {
    const before = this.seen;
    await this.list();
    const differs = before !== null && before !== this.seen;
    if (differs && tell) this.emit({ from: 'elsewhere' });
    return differs;
  }

  /** After this page's own change: what it read is the library now; the others are told */
  private async changed(): Promise<void> {
    this.refreshing = this.refreshing.then(
      () => this.reread(false),
      () => this.reread(false)
    );
    await this.refreshing.catch(() => undefined);
    this.backend.announce();
    this.emit({ from: 'here' });
  }

  private emit(c: LibraryChange): void {
    for (const fn of [...this.listeners]) fn(c);
  }
}

function fingerprint(entries: readonly LibraryEntry[], removed: readonly string[]): string {
  const chains = entries.map(e => `${e.id}@${e.revision ?? '?'}${e.ok ? '' : '!'}`).sort();
  return JSON.stringify([chains, [...removed].sort()]);
}
