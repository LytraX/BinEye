/**
 * The Entropy view's numbers (UI.md, "The Entropy view"), read from its hidden ops
 * (projection/hidden-ids.ts: `<id>~entropy`, `<id>~freq`), never computed here:
 * - **Per block**, as it streams: windows of Entropy's `blocks` output, 8,192 blocks (96 KiB) a
 *   request, in order from the first, so a 2 GiB file draws as the op goes; then the whole value's
 *   `entropy`, once Per block is whole;
 * - **the counts**, once: Byte frequency's list of 256 numbers, whole when the op ends.
 * A new value (the hidden op's key) starts again.
 */
import { useEffect, useRef, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { LIST_TRAILER, itemRange, readListTrailer } from '@shared/tools/bitsmixer/list-value';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { entropyId, frequencyId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { runtime } from '@/bitsmixer/engine/runtime';
import { ENTROPY_ITEM, itemsOfSize, readEntropies } from './entropy-model';

/** Blocks one request reads */
export const BLOCKS_CHUNK = 8192;
const PRIORITY = 4;

export interface EntropyBlocks {
  /** The entropies read so far, `count` of them */
  values: Float64Array;
  count: number;
  /** Every block is read */
  complete: boolean;
  /** The whole value's entropy, once Per block is whole */
  whole: number | null;
  /** The op failed (its error), or the value upstream did */
  error: BmErrorInfo | null;
  /** A request is under way */
  reading: boolean;
  /** Changes with every read, for the drawing */
  version: number;
}

function errorOf(e: unknown): BmErrorInfo | null {
  if (e instanceof BmError && e.key) return { key: e.key, values: e.values ?? {}, node: e.node };
  return null;
}

function retryable(e: unknown): boolean {
  return e instanceof BmError && (e.code === 'engine-gone' || e.code === 'stale');
}

/**
 * @param monitor the Entropy view's id
 * @param active the view has a value and is in Entropy mode
 * @param epoch the hidden op's value key: a new one reads again from the start
 */
export function useEntropyBlocks(
  monitor: string,
  active: boolean,
  epoch: string | undefined
): EntropyBlocks {
  const buf = useRef(new Float64Array(1024));
  const [state, setState] = useState<Omit<EntropyBlocks, 'values'>>({
    count: 0,
    complete: false,
    whole: null,
    error: null,
    reading: false,
    version: 0,
  });
  const [retry, setRetry] = useState(0);
  const pending = useRef<BmRequest | null>(null);

  // A new value: read again from the first block
  useEffect(() => {
    pending.current?.cancel();
    pending.current = null;
    setState(s => ({
      count: 0,
      complete: false,
      whole: null,
      error: null,
      reading: false,
      version: s.version + 1,
    }));
  }, [monitor, active, epoch]);

  useEffect(() => {
    if (!active || pending.current || state.error) return;
    if (state.complete && state.whole !== null) return;
    const have = state.count;
    let gone = false;
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const id = entropyId(monitor);
      // Every block read: the whole value's entropy, a 12-byte number
      const r = state.complete
        ? client.request(id, 'entropy', 0, ENTROPY_ITEM, { priority: PRIORITY })
        : client.request(id, 'blocks', have * ENTROPY_ITEM, BLOCKS_CHUNK * ENTROPY_ITEM, {
            priority: PRIORITY,
          });
      pending.current = r;
      setState(s => (s.reading ? s : { ...s, reading: true }));
      r.result.then(
        w => {
          if (pending.current !== r) return;
          pending.current = null;
          if (state.complete) {
            const n = readNumber(w.bytes);
            setState(s => ({
              ...s,
              whole: n?.kind === 'float' ? n.value : 0,
              reading: false,
              version: s.version + 1,
            }));
            return;
          }
          // The items in this window: up to the trailer once the size is known
          const all = w.size !== null ? itemsOfSize(w.size) : Number.POSITIVE_INFINITY;
          const got = readEntropies(w.bytes, Math.max(0, all - have));
          let b = buf.current;
          if (have + got.length > b.length) {
            const grown = new Float64Array(Math.max(b.length * 2, have + got.length));
            grown.set(b.subarray(0, have));
            buf.current = b = grown;
          }
          b.set(got, have);
          const count = have + got.length;
          const complete = w.size !== null && count >= all;
          setState(s => ({
            ...s,
            count,
            complete,
            reading: !complete,
            version: s.version + 1,
          }));
          // A short answer of a value not whole yet: asked again (the op is still running)
          if (!complete && got.length === 0) setTimeout(() => setRetry(n => n + 1), 50);
        },
        (e: unknown) => {
          if (pending.current !== r) return;
          pending.current = null;
          if (retryable(e)) {
            setState(s => ({ ...s, reading: false }));
            setTimeout(() => setRetry(n => n + 1), 100);
            return;
          }
          setState(s => ({ ...s, reading: false, error: errorOf(e) ?? s.error }));
        }
      );
    });
    return () => {
      gone = true;
    };
  }, [monitor, active, state.count, state.complete, state.whole, state.error, retry]);

  useEffect(() => () => pending.current?.cancel(), []);

  return { ...state, values: buf.current };
}

export interface ByteCounts {
  /** Each byte value's count, once the op is done */
  counts: number[] | null;
  error: BmErrorInfo | null;
  reading: boolean;
}

/**
 * Byte frequency's 256 counts: the whole list, once (the op ends before it has any)
 * @param epoch the hidden op's value key
 */
export function useByteCounts(
  monitor: string,
  active: boolean,
  epoch: string | undefined
): ByteCounts {
  const [state, setState] = useState<ByteCounts>({ counts: null, error: null, reading: false });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setState({ counts: null, error: null, reading: false });
  }, [monitor, active, epoch]);
  useEffect(() => {
    if (!active) return;
    let pending: BmRequest | null = null;
    let gone = false;
    void runtime.ensureClient().then(client => {
      if (gone) return;
      // 256 numbers of at most 12 bytes, their index (16 bytes each) and the trailer
      const r = client.request(frequencyId(monitor), 'counts', 0, 256 * (12 + 16) + LIST_TRAILER, {
        priority: PRIORITY,
      });
      pending = r;
      setState(s => ({ ...s, reading: true }));
      r.result.then(
        w => {
          if (gone) return;
          const size = w.size ?? w.bytes.byteLength;
          const info = readListTrailer(w.bytes.subarray(size - LIST_TRAILER, size), size);
          if (!info || info.count !== 256) {
            setState({ counts: null, error: null, reading: false });
            return;
          }
          const counts: number[] = [];
          for (let i = 0; i < 256; i++) {
            const at = info.stride ? undefined : info.indexOffset + i * 16;
            const range = itemRange(
              info,
              i,
              at === undefined ? undefined : w.bytes.subarray(at, at + 16)
            );
            const n = range
              ? readNumber(w.bytes.subarray(range.offset, range.offset + range.length))
              : null;
            counts.push(n?.kind === 'integer' ? Number(n.value) : 0);
          }
          setState({ counts, error: null, reading: false });
        },
        (e: unknown) => {
          if (gone) return;
          if (retryable(e)) {
            setTimeout(() => setRetry(n => n + 1), 100);
            return;
          }
          setState({ counts: null, error: errorOf(e), reading: false });
        }
      );
    });
    return () => {
      gone = true;
      pending?.cancel();
    };
  }, [monitor, active, epoch, retry]);
  return state;
}
