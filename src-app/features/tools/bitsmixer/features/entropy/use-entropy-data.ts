/**
 * The Entropy view's numbers (UI.md, "The Entropy view"), read from its hidden ops
 * (projection/hidden-ids.ts: `<id>~entropy`, `<id>~freq`), never computed here:
 * - **Per block**, as it streams: windows of Entropy's `blocks` output, 8,192 blocks (96 KiB) a
 *   request, in order from the first, so a 2 GiB file draws as the op goes; then the whole value's
 *   `entropy`, once Per block is whole;
 * - **the counts**, once: Byte frequency's list of 256 numbers, whole when the op ends.
 * A list of counts wired into the view is read from the output that gives it.
 * A new value (the op's key) starts again.
 */
import { useEffect, useRef, useState } from 'react';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError, errorInfoOf, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { LIST_TRAILER } from '@shared/tools/bitsmixer/list-value';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { entropyId, frequencyId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { readCounts } from '@shared/tools/bitsmixer/entropy/counts';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import {
  BLOCKS_CHUNK,
  ENTROPY_ITEM,
  itemsOfSize,
  readByteCounts,
  readEntropies,
} from '@shared/tools/bitsmixer/entropy/entropy-model';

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
  const ensureClient = useViewClient();
  const buf = useRef(new Float64Array(1024));
  // `epoch`: the value the state is of, so nothing is asked from another value's count
  const [state, setState] = useState<Omit<EntropyBlocks, 'values'> & { epoch?: string }>({
    epoch,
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
      epoch,
      count: 0,
      complete: false,
      whole: null,
      error: null,
      reading: false,
      version: s.version + 1,
    }));
  }, [monitor, active, epoch]);

  useEffect(() => {
    if (!active || state.epoch !== epoch || pending.current || state.error) return;
    if (state.complete && state.whole !== null) return;
    const have = state.count;
    let gone = false;
    void ensureClient().then(client => {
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
          if (isRetryable(e)) {
            setState(s => ({ ...s, reading: false }));
            setTimeout(() => setRetry(n => n + 1), 100);
            return;
          }
          setState(s => ({ ...s, reading: false, error: errorInfoOf(e) ?? s.error }));
        }
      );
    });
    return () => {
      gone = true;
    };
  }, [
    monitor,
    active,
    epoch,
    state.epoch,
    state.count,
    state.complete,
    state.whole,
    state.error,
    retry,
    ensureClient,
  ]);

  useEffect(() => () => pending.current?.cancel(), []);

  return { ...state, values: buf.current };
}

interface ReadOnce<T> {
  value: T | null;
  error: BmErrorInfo | null;
}

/**
 * A small value read whole, once, from the node `from` (null: nothing to read)
 * @param epoch the node's value key: a new one reads again
 */
function useReadOnce<T>(
  from: string | null,
  port: string | undefined,
  epoch: string | undefined,
  read: (
    client: BmClient,
    node: string,
    port: string | undefined,
    signal: AbortSignal
  ) => Promise<T>
): ReadOnce<T> {
  const ensureClient = useViewClient();
  const [state, setState] = useState<ReadOnce<T>>({ value: null, error: null });
  const [retry, setRetry] = useState(0);
  useEffect(() => setState({ value: null, error: null }), [from, port, epoch]);
  useEffect(() => {
    if (from === null) return;
    const stop = new AbortController();
    const { signal } = stop;
    void ensureClient().then(async client => {
      if (signal.aborted) return;
      try {
        const value = await read(client, from, port, signal);
        if (!signal.aborted) setState({ value, error: null });
      } catch (e) {
        if (signal.aborted) return;
        if (isRetryable(e)) setTimeout(() => setRetry(n => n + 1), 100);
        else setState({ value: null, error: errorInfoOf(e) });
      }
    });
    return () => stop.abort();
  }, [from, port, epoch, retry, read, ensureClient]);
  return state;
}

// 256 numbers of at most 12 bytes, their index (16 bytes each) and the trailer
const COUNTS_SIZE = 256 * (12 + 16) + LIST_TRAILER;

const readFrequency = async (
  client: BmClient,
  node: string,
  port: string | undefined,
  signal: AbortSignal
) => {
  const options = { priority: PRIORITY, signal };
  return readByteCounts(await client.request(node, port, 0, COUNTS_SIZE, options).result);
};

/**
 * Byte frequency's 256 counts: the whole list, once (the op ends before it has any)
 * @param epoch the hidden op's value key
 */
export function useByteCounts(monitor: string, active: boolean, epoch: string | undefined) {
  return useReadOnce(active ? frequencyId(monitor) : null, 'counts', epoch, readFrequency);
}

const readList = async (
  client: BmClient,
  node: string,
  port: string | undefined,
  signal: AbortSignal
) => {
  const counts = await readCounts(client, node, port, PRIORITY, signal);
  if (!counts) throw new BmError('op-error', '', { key: 'engine.errors.listInvalid' });
  return counts;
};

/** The counts of a list output, or why they aren't ones (null: no list to read) */
export function useListCounts(node: string | null, port: string | undefined) {
  return useReadOnce(node, port, useValueKey(node, port), readList);
}
