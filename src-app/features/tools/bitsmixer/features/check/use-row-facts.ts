/**
 * What a failing Check row found (design section 5), read from its hidden ops through
 * ordinary windows, never whole: the item that decided a list's row (the first false for *all*, the
 * first true for *none*, the trues counted for *exactly n*), the values on both sides, where two
 * values differ (Equal's Same for, then each side's bytes there), a value's start or end. Read
 * again when the row's result changes (its value key).
 */
import { useEffect, useState } from 'react';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { ListInfo } from '@shared/tools/bitsmixer/list-value';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import { readListInfo, readListItem, ITEM_PREVIEW } from '@/bitsmixer/features/lists/use-list';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import {
  rowNodeId,
  typedBytesHex,
  type CheckRow,
  type RowEnds,
} from '@shared/tools/bitsmixer/projection/check';
import type { ReadValue, RowFacts } from './check-words';

/** How many bytes of a bools list a window reads while looking for the decisive item */
const SCAN_WINDOW = 64 * 1024;
const PRIORITY = 3;

async function read(client: BmClient, node: string, port: string, offset: number, length: number) {
  return client.request(node, port, offset, length, { priority: PRIORITY }).result;
}

async function readValue(
  client: BmClient,
  end: { node: string; port: string },
  type: string,
  offset = 0,
  length = ITEM_PREVIEW
): Promise<ReadValue> {
  const w = await read(client, end.node, end.port, offset, length);
  return { type, head: w.bytes, size: w.size };
}

/**
 * The decisive item of a list of bools: the first false (`want` false) or true (`want` true), and
 * how many trues there are when `count` (exactly n). Strided bools are read a window at a time
 */
async function decisive(
  client: BmClient,
  node: string,
  info: ListInfo,
  want: boolean,
  count: boolean
): Promise<{ index: number | null; trues: number }> {
  let trues = 0;
  let index: number | null = null;
  if (info.stride === 1) {
    for (let at = 0; at < info.count; at += SCAN_WINDOW) {
      const n = Math.min(SCAN_WINDOW, info.count - at);
      const w = await read(client, node, 'out', info.base + at, n);
      for (let k = 0; k < w.bytes.byteLength; k++) {
        const v = w.bytes[k] === 1;
        if (v) trues++;
        if (index === null && v === want) {
          index = at + k;
          if (!count) return { index, trues };
        }
      }
    }
    return { index, trues };
  }
  // An indexed list (not made per item): item by item, the first 4096
  for (let i = 0; i < Math.min(info.count, 4096); i++) {
    const it = await readListItem(client, node, 'out', info, i, 1, PRIORITY);
    const v = !!it && it.head[0] === 1;
    if (v) trues++;
    if (index === null && v === want) {
      index = i;
      if (!count) break;
    }
  }
  return { index, trues };
}

/** A read that may be refused in words: null then, so the facts read before and after it stay */
async function orNull<T>(f: () => Promise<T | null>): Promise<T | null> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof BmError) return null;
    throw e;
  }
}

function countOf(b: Uint8Array): number | null {
  const n = readNumber(b);
  return n && n.kind === 'integer' ? Number(n.value) : null;
}

/**
 * The facts of a failing row (null while they're read, or for a row that passed). `subject` is the
 * type the test sees (an item's for a list's items); `leftType` the left value's own
 */
export function useRowFacts(
  check: string,
  row: CheckRow,
  ends: RowEnds | undefined,
  subject: string,
  failed: boolean
): RowFacts | null {
  const key = useValueKey(ends?.final ?? null);
  const [facts, setFacts] = useState<RowFacts | null>(null);
  /** Bumped to ask again: the engine restarted, or an edit made a read stale */
  const [retry, setRetry] = useState(0);
  const shape = JSON.stringify([row.what, row.test, row.quant, row.n, row.against]);
  useEffect(() => {
    if (!failed || !ends) {
      setFacts(null);
      return;
    }
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void runtime.ensureClient().then(async client => {
      try {
        const f: RowFacts = {};
        if (ends.test) {
          // A list's items: the test's bools decide; read the item that did
          const info = await readListInfo(client, ends.test, 'out', PRIORITY);
          if (!info || gone) return;
          const quant = row.quant ?? 'all';
          const { index, trues } = await decisive(
            client,
            ends.test,
            info,
            quant === 'none',
            quant === 'exactly'
          );
          f.passing = trues;
          if (index !== null && quant !== 'any' && quant !== 'exactly') {
            f.item = { index, count: info.count };
            // A match that has no value of its own (an object or an array, for is of type) can't
            // be read as an item: the row's words go on without it, and keep the kind below
            const it = await orNull(async () => {
              const list = await readListInfo(client, ends.left.node, ends.left.port, PRIORITY);
              if (!list || list.count !== info.count) return null;
              return readListItem(client, ends.left.node, ends.left.port, list, index);
            });
            if (it) f.left = { type: subject, head: it.head, size: it.length };
            if (row.test === 'ofType') {
              const kinds = rowNodeId(check, row.id, 'k');
              const kl = await readListInfo(client, kinds, 'out', PRIORITY);
              const k = kl ? await readListItem(client, kinds, 'out', kl, index) : null;
              if (k) f.kind = new TextDecoder().decode(k.head);
            }
          } else {
            f.item = { index: index ?? 0, count: info.count };
          }
          if (ends.right && f.left) f.right = await readValue(client, ends.right, subject);
        } else if (row.test === 'exists' || row.test === 'missing') {
          const w = await read(client, ends.left.node, ends.left.port, 0, 16);
          f.matches = countOf(w.bytes) ?? 0;
        } else if (ends.same) {
          // = on bytes and text: where they differ, then each side there
          const w = await read(client, ends.same, 'same', 0, 16);
          const same = countOf(w.bytes) ?? 0;
          f.same = same;
          // Text is read from up to 3 bytes before, so its words start on the whole character the
          // difference falls in (both sides have the same bytes up to there)
          const lead = subject === 'text' ? Math.min(same, 3) : 0;
          const width = subject === 'text' ? 24 + lead : 1;
          f.lead = lead;
          f.left = await readValue(client, ends.left, subject, same - lead, width);
          if (ends.right)
            f.right = await readValue(client, ends.right, subject, same - lead, width);
          // The sizes, for one that's the start of the other
          const sl = await read(client, ends.left.node, ends.left.port, 0, 1);
          f.left = { ...f.left, size: sl.size };
          if (ends.right) {
            const sr = await read(client, ends.right.node, ends.right.port, 0, 1);
            f.right = { ...(f.right as ReadValue), size: sr.size };
          }
        } else {
          f.left = await readValue(client, ends.left, subject);
          if (ends.right) f.right = await readValue(client, ends.right, subject);
          if (row.test === 'starts' || row.test === 'ends') {
            const want = row.against?.kind === 'typed' ? row.against : null;
            const size = f.left.size ?? 0;
            // The right side's length in bytes: a typed value's, or the other input's size
            let m: number | null = null;
            if (want && subject === 'bytes')
              m = (typedBytesHex(want.text, want.form ?? 'hex')?.length ?? 0) / 2;
            else if (want) m = new TextEncoder().encode(want.text).byteLength;
            else if (f.right?.size !== null && f.right?.size !== undefined) m = f.right.size;
            if (m !== null && m > 0) {
              const length = Math.min(m, size);
              f.edgeRange = { offset: row.test === 'starts' ? 0 : size - length, length };
            }
            // On bytes: the left's bytes at that edge, for the words
            if (subject === 'bytes') {
              const n = Math.max(1, m ?? 1);
              const at = row.test === 'starts' ? 0 : Math.max(0, size - n);
              const e = await read(client, ends.left.node, ends.left.port, at, Math.min(n, size));
              f.edge = e.bytes;
            }
          }
        }
        if (!gone) setFacts(f);
      } catch (e) {
        if (gone || !(e instanceof BmError)) return;
        setFacts({});
        if (isRetryable(e))
          timer = setTimeout(() => setRetry(n => n + 1), e.code === 'stale' ? 20 : 100);
      }
    });
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // shape: the row's own fields; key: its result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    failed,
    key,
    shape,
    ends?.final,
    ends?.test,
    ends?.left.node,
    ends?.right?.node,
    subject,
    retry,
  ]);
  return facts;
}
