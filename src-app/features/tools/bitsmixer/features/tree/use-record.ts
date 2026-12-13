/**
 * A record read through windows (UI.md, "The Tree monitor"; ENGINE.md, "Records"): the trailer at
 * the value's end, the items a page at a time (256 items, 8 KiB), and the source bytes the rows
 * show, in 4 KiB blocks. Nothing else of the value is read, so a 100 MB record costs what's on
 * screen.
 *
 * - **Asked as the view needs them:** `want()` names the items and the byte ranges of the rows on
 *   screen; what isn't here is asked at once, the visible first. At most 1024 pages and 2048
 *   blocks are kept.
 * - **The comments**: the comment table after the items, read whole once a view asks
 *   for it (`wantComments`, the row menu's toggle), up to MAX_COMMENTS (1 MiB of table).
 * - **A Fields record's tables** (its enums' and flags' names): read whole once a view shows a
 *   Fields record that has any (`wantFieldTables`), with the names they point at, up to
 *   MAX_TABLE_BYTES each.
 * - **The stale layer:** a new value of the same source (an edit upstream, a new generation) keeps
 *   the old value's reads on screen until the new one's trailer and the rows' items are here, an
 *   error, or 1 s: the tree never blanks while its value changes (as the hex monitor).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import {
  recordItemOf,
  COMMENT_SIZE,
  commentsOffset,
  decodeComment,
  decodeTrailer,
  ITEM_SIZE,
  resolveAlias,
  TRAILER_SIZE,
  type RecordComment,
  type RecordItem,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import {
  decodeFieldTables,
  fieldTablesNeed,
  type FieldTable,
} from '@shared/tools/bitsmixer/record/fields-text';
import { runtime } from '@/bitsmixer/engine/runtime';
import { sharedRequest } from '@/bitsmixer/engine/shared-reads';
import { useValueKey } from '@/bitsmixer/stores/engine-store';

export const PAGE_ITEMS = 256;
export const BLOCK = 4096;
const KEEP_PAGES = 1024;
const KEEP_BLOCKS = 2048;
const STALE_MS = 1000;
const PRIORITY = 10;
/** The comments a view reads at most (16 bytes each): the first ones in the file past it */
export const MAX_COMMENTS = 65536;
/** A Fields record's tables, and its names, are read up to this size: past it, no names are shown */
export const MAX_TABLE_BYTES = 1 << 20;
/** Reads of a value's tables at most: one that failed is asked again, up to this many in all */
const TABLE_TRIES = 3;
/** Failed reads of a value after which the view asks again for what it misses, up to this many */
const READ_RETRIES = 20;
const RETRY_MS = 100;

/** Where a record value is in the engine: a node's output port */
export interface RecordEnd {
  node: string;
  port?: string;
}

/** One value's reads */
class Reads {
  constructor(readonly valueKey?: string) {}

  trailer: RecordTrailer | null = null;
  size: number | null = null;
  pages = new Map<number, RecordItem[]>();
  blocks = new Map<number, Uint8Array>();
  error: BmErrorInfo | null = null;
  /** The value isn't a record (another value wired in) */
  notRecord = false;
  /** The comment table, in file order, once asked and read */
  comments: RecordComment[] | null = null;
  /** Reads that failed and were worth asking again */
  retries = 0;
  /** A Fields record's tables, once asked and read */
  fieldTables: FieldTable[] | null = null;
  /** Their read is on its way, or done */
  fieldTablesAsked = false;
  /** Their reads started for this value: one that failed may be asked again, a few times */
  fieldTablesTries = 0;

  /** The item as written (an alias stays one) */
  rawItem(i: number): RecordItem | undefined {
    const page = this.pages.get(Math.floor(i / PAGE_ITEMS));
    return page?.[i % PAGE_ITEMS];
  }

  /** The item, a YAML alias followed to its anchor's item, once that's here */
  item(i: number): RecordItem | undefined {
    const raw = this.rawItem(i);
    if (raw?.kind !== 'alias') return raw;
    // The anchor's item comes before the alias, and is never an alias itself
    if (raw.first >= i) return undefined;
    const target = this.rawItem(raw.first);
    return target && target.kind !== 'alias' ? resolveAlias(raw, target, i) : undefined;
  }

  /** Source bytes [offset, offset + n), when every block of them is here */
  bytes(offset: number, n: number): Uint8Array | undefined {
    if (n <= 0) return new Uint8Array(0);
    const first = Math.floor(offset / BLOCK);
    const last = Math.floor((offset + n - 1) / BLOCK);
    if (first === last) {
      const b = this.blocks.get(first);
      return b ? b.subarray(offset - first * BLOCK, offset - first * BLOCK + n) : undefined;
    }
    for (let k = first; k <= last; k++) if (!this.blocks.has(k)) return undefined;
    const out = new Uint8Array(n);
    for (let k = first; k <= last; k++) {
      const b = this.blocks.get(k);
      if (!b) return undefined;
      const from = Math.max(offset, k * BLOCK);
      const to = Math.min(offset + n, k * BLOCK + b.byteLength);
      out.set(b.subarray(from - k * BLOCK, to - k * BLOCK), from - offset);
    }
    return out;
  }

  trim(): void {
    for (const k of this.pages.keys()) {
      if (this.pages.size <= KEEP_PAGES) break;
      this.pages.delete(k);
    }
    for (const k of this.blocks.keys()) {
      if (this.blocks.size <= KEEP_BLOCKS) break;
      this.blocks.delete(k);
    }
  }
}

export interface RecordView {
  /** The source key that owns the item offsets currently shown. */
  valueKey?: string;
  /** The trailer of what's shown (the value now, or the stale layer) */
  trailer: RecordTrailer | null;
  /** The item, an alias followed (once its anchor's item is here) */
  item(i: number): RecordItem | undefined;
  /** The item as written: an alias stays one */
  rawItem(i: number): RecordItem | undefined;
  bytes(offset: number, n: number): Uint8Array | undefined;
  /** Names what the rows on screen need; what's missing is asked */
  want(items: readonly number[], ranges: readonly { offset: number; length: number }[]): void;
  /** Reads `n` source bytes now, from the engine (a path's whole name, a pin's preview) */
  read(offset: number, n: number): Promise<Uint8Array>;
  error: BmErrorInfo | null;
  notRecord: boolean;
  stale: boolean;
  /** Changes when a read arrives: the view draws again */
  version: number;
  /** Changes with each new value: what was open is looked up again */
  epoch: number;
  /** The comment table, in file order, once `wantComments` read it; null before */
  comments: RecordComment[] | null;
  /** Reads the comment table (the first MAX_COMMENTS), once */
  wantComments(): void;
  /** A Fields record's enum and flags tables, once `wantFieldTables` read them; null before */
  fieldTables?: FieldTable[] | null;
  /** Reads a Fields record's tables and their names, once */
  wantFieldTables?(): void;
}

/**
 * A Fields record's enum and flags tables with the names they point at, read through `get`: null
 * when they're larger than a view reads (MAX_TABLE_BYTES); a read that comes back short throws, as
 * one that failed does
 */
export async function readFieldTables(
  t: RecordTrailer,
  get: (offset: number, n: number) => Promise<Uint8Array>
): Promise<FieldTable[] | null> {
  if (!t.tables) return [];
  const room = Math.min(t.itemsOffset - t.tablesAt, MAX_TABLE_BYTES);
  let bytes: Uint8Array = new Uint8Array(0);
  // The directory, then the heads, then the entries: each read says what the next needs
  for (let need = fieldTablesNeed(bytes, t.tables); need > bytes.length; ) {
    if (need > room) return null;
    bytes = await get(t.tablesAt, need);
    if (bytes.length < need) throw new Error('The record is incomplete.');
    need = fieldTablesNeed(bytes, t.tables);
  }
  const namesSize = t.tablesAt - t.namesAt;
  const names = namesSize <= MAX_TABLE_BYTES ? await get(t.namesAt, namesSize) : new Uint8Array(0);
  return decodeFieldTables(bytes, t.tables, names);
}

export function useRecord(end: RecordEnd | null): RecordView {
  // A new value is a new key of its node: an edit elsewhere keeps the reads
  const valueKey = useValueKey(end?.node, end?.port);
  const fresh = useRef(new Reads());
  const shown = useRef<Reads | null>(null);
  const pending = useRef(new Map<string, BmRequest>());
  const [version, bump] = useReducer((v: number) => v + 1, 0);
  const [epoch, setEpoch] = useState(0);
  const [retry, setRetry] = useState(0);
  const staleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastEnd = useRef<string | null>(null);
  const endKey = end ? `${end.node}.${end.port ?? ''}` : null;

  const settle = useCallback(() => {
    shown.current = null;
    if (staleTimer.current) clearTimeout(staleTimer.current);
    staleTimer.current = null;
  }, []);

  // A new value: the old reads stay shown (the same source) until the new ones replace them
  useEffect(() => {
    const same = endKey !== null && lastEnd.current === endKey;
    lastEnd.current = endKey;
    for (const r of pending.current.values()) r.cancel();
    pending.current.clear();
    const old = fresh.current;
    fresh.current = new Reads(valueKey);
    if (same && old.trailer) {
      shown.current = old;
      if (staleTimer.current) clearTimeout(staleTimer.current);
      staleTimer.current = setTimeout(() => {
        settle();
        bump();
      }, STALE_MS);
    } else settle();
    setEpoch(e => e + 1);
    bump();
  }, [endKey, valueKey, settle]);

  // The trailer: the value's size, then its last 64 bytes
  useEffect(() => {
    if (!end) return;
    const reads = fresh.current;
    let gone = false;
    const fail = (e: unknown) => {
      if (gone || fresh.current !== reads) return;
      if (isRetryable(e)) {
        setTimeout(() => setRetry(n => n + 1), e.code === 'stale' ? 20 : 100);
        return;
      }
      if (e instanceof BmError && e.code === 'cancelled') return;
      reads.error =
        e instanceof BmError
          ? { key: e.key ?? 'engine.errors.ioError', values: e.values ?? {}, node: e.node }
          : { key: 'engine.errors.ioError', values: {} };
      settle();
      bump();
    };
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const first = sharedRequest(client, end.node, end.port, 0, 1, { priority: PRIORITY });
      pending.current.set('size', first);
      first.result.then(w => {
        pending.current.delete('size');
        if (gone || fresh.current !== reads) return;
        const size = w.size;
        if (size === null || size < TRAILER_SIZE) {
          reads.notRecord = true;
          settle();
          bump();
          return;
        }
        reads.size = size;
        const tr = sharedRequest(client, end.node, end.port, size - TRAILER_SIZE, TRAILER_SIZE, {
          priority: PRIORITY,
        });
        pending.current.set('trailer', tr);
        tr.result.then(t => {
          pending.current.delete('trailer');
          if (gone || fresh.current !== reads) return;
          reads.trailer = decodeTrailer(t.bytes);
          if (!reads.trailer) reads.notRecord = true;
          bump();
        }, fail);
      }, fail);
    });
    return () => {
      gone = true;
    };
    // epoch: a new value; retry: asked again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endKey, epoch, retry]);

  // Unmount: nothing left pending
  useEffect(
    () => () => {
      for (const r of pending.current.values()) r.cancel();
      if (staleTimer.current) clearTimeout(staleTimer.current);
    },
    []
  );

  const ask = useCallback(
    (key: string, offset: number, length: number, done: (bytes: Uint8Array) => void) => {
      if (!end || pending.current.has(key)) return;
      const reads = fresh.current;
      void runtime.ensureClient().then(client => {
        if (fresh.current !== reads || pending.current.has(key)) return;
        const r = sharedRequest(client, end.node, end.port, offset, length, { priority: PRIORITY });
        pending.current.set(key, r);
        r.result.then(
          w => {
            if (pending.current.get(key) === r) pending.current.delete(key);
            if (fresh.current !== reads) return;
            done(w.bytes);
            reads.trim();
            bump();
          },
          (e: unknown) => {
            if (pending.current.get(key) === r) pending.current.delete(key);
            // Drawn again, the view asks again for what it still misses
            if (!isRetryable(e) || fresh.current !== reads || reads.retries >= READ_RETRIES) return;
            reads.retries++;
            setTimeout(() => {
              if (fresh.current === reads) bump();
            }, RETRY_MS);
          }
        );
      });
    },
    [end]
  );

  const want = useCallback(
    (items: readonly number[], ranges: readonly { offset: number; length: number }[]) => {
      const reads = fresh.current;
      const t = reads.trailer;
      if (!t) return;
      // Item pages, and the pages of the anchors the aliases among them point at (YAML)
      const pages = new Set(items.map(i => Math.floor(i / PAGE_ITEMS)));
      for (const i of items) {
        const raw = reads.rawItem(i);
        if (raw?.kind === 'alias' && raw.first < i) pages.add(Math.floor(raw.first / PAGE_ITEMS));
      }
      for (const p of pages) {
        if (reads.pages.has(p) || p * PAGE_ITEMS >= t.itemCount) continue;
        const n = Math.min(PAGE_ITEMS, t.itemCount - p * PAGE_ITEMS);
        ask(`p${p}`, t.itemsOffset + p * PAGE_ITEMS * ITEM_SIZE, n * ITEM_SIZE, bytes => {
          const list: RecordItem[] = [];
          for (let i = 0; i + ITEM_SIZE <= bytes.byteLength; i += ITEM_SIZE) {
            list.push(recordItemOf(bytes, i, t));
          }
          reads.pages.set(p, list);
        });
      }
      // Source blocks, in runs of up to 16 missing blocks (64 KiB) a request
      const missing = new Set<number>();
      for (const r of ranges) {
        if (r.length <= 0) continue;
        const end = Math.min(r.offset + r.length, t.itemsOffset);
        for (let k = Math.floor(r.offset / BLOCK); k * BLOCK < end; k++) {
          if (!reads.blocks.has(k)) missing.add(k);
        }
      }
      const sorted = [...missing].sort((a, b) => a - b);
      for (let i = 0; i < sorted.length; ) {
        let j = i;
        while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1 && j - i < 15) j++;
        const from = sorted[i];
        const count = j - i + 1;
        const length = Math.min(count * BLOCK, t.itemsOffset - from * BLOCK);
        ask(`b${from}`, from * BLOCK, length, bytes => {
          for (let k = 0; k < count; k++) {
            const part = bytes.subarray(k * BLOCK, (k + 1) * BLOCK);
            if (part.byteLength) reads.blocks.set(from + k, part);
          }
        });
        i = j + 1;
      }
      // The stale layer goes once the new value's trailer and the rows' items are here
      if (shown.current && items.every(i => reads.item(i) !== undefined)) {
        settle();
        bump();
      }
    },
    [ask, settle]
  );

  const wantComments = useCallback(() => {
    const reads = fresh.current;
    const t = reads.trailer;
    if (!t || reads.comments) return;
    if (!t.comments) {
      reads.comments = [];
      bump();
      return;
    }
    const n = Math.min(t.comments, MAX_COMMENTS);
    ask('comments', commentsOffset(t), n * COMMENT_SIZE, bytes => {
      const list: RecordComment[] = [];
      for (let i = 0; i + COMMENT_SIZE <= bytes.byteLength; i += COMMENT_SIZE) {
        list.push(decodeComment(bytes, i));
      }
      reads.comments = list;
    });
  }, [ask]);

  const read = useCallback(
    async (offset: number, n: number): Promise<Uint8Array> => {
      if (!end) return new Uint8Array(0);
      const client = await runtime.ensureClient();
      const w = await client.request(end.node, end.port, offset, n, { priority: PRIORITY }).result;
      return w.bytes;
    },
    [end]
  );

  const wantFieldTables = useCallback(() => {
    const reads = fresh.current;
    const t = reads.trailer;
    if (!t || !end || reads.fieldTablesAsked || reads.fieldTablesTries >= TABLE_TRIES) return;
    reads.fieldTablesAsked = true;
    reads.fieldTablesTries++;
    // A read that failed (the engine busy with a new run, its value not all there yet) leaves the
    // tables to be asked again when the view next wants them; a value's tables are asked a few
    // times at most, so a read that always fails isn't asked over and over
    const failed = () => {
      if (fresh.current === reads) reads.fieldTablesAsked = false;
    };
    if (!t.tables) {
      reads.fieldTables = [];
      bump();
      return;
    }
    void (async () => {
      const client = await runtime.ensureClient();
      const tables = await readFieldTables(
        t,
        async (offset, n) =>
          (await client.request(end.node, end.port, offset, n, { priority: PRIORITY }).result).bytes
      );
      if (fresh.current !== reads || !tables) return;
      reads.fieldTables = tables;
      bump();
    })().catch(failed);
  }, [end]);

  // One object per read that arrived (version) and per value (epoch): the effects that take it
  // run again only then
  const stale = shown.current !== null;
  return useMemo<RecordView>(() => {
    const view = shown.current ?? fresh.current;
    return {
      valueKey: view.valueKey,
      trailer: view.trailer,
      item: i => view.item(i),
      rawItem: i => view.rawItem(i),
      bytes: (o, n) => view.bytes(o, n),
      want,
      read,
      error: fresh.current.error,
      notRecord: fresh.current.notRecord,
      stale,
      version,
      epoch,
      comments: view.comments,
      wantComments,
      fieldTables: view.fieldTables,
      wantFieldTables,
    };
  }, [version, epoch, want, read, stale, wantComments, wantFieldTables]);
}
