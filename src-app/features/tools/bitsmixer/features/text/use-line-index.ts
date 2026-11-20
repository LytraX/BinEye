/**
 * The text monitor's line numbers (UI.md, "The text monitor's line index"): the newlines in each
 * 64 KiB block, counted by the engine (the hidden op `<monitor>~lines`, engine/graph-glue.ts) and
 * read here as 4 bytes a block, never the value itself. Asked in order from block 0, 1024 blocks
 * (64 MiB of the value) a request, up to the blocks `wanted`; a new value starts again. Until a
 * block's count before it is known, its lines show byte offsets instead (`before` is null).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BmError } from '@shared/bitsmixer/client/errors';
import type { BmRequest } from '@shared/bitsmixer/client/types';
import { lineIndexId } from '@/bitsmixer/engine/graph-glue';
import { runtime } from '@/bitsmixer/engine/runtime';

/** Blocks one request counts: 1024 blocks of 64 KiB, 64 MiB of the value */
export const INDEX_CHUNK = 1024;
const PRIORITY = 4;

export interface LineIndex {
  /** Newlines before a block, or null while they aren't counted */
  before(block: number): number | null;
  /** Blocks counted so far */
  counted: number;
  /** Every block is counted: the value's newlines in all */
  total: number | null;
  /** A request is under way */
  counting: boolean;
}

interface Counts {
  /** prefix[b]: newlines before block b; prefix.length - 1 blocks counted */
  prefix: number[];
  complete: boolean;
}

/**
 * @param monitor the text monitor's id (its index is `<id>~lines`)
 * @param active the monitor has a value in the engine
 * @param wanted how many blocks to count: the value's own when its size is known (`exact`), else
 *   as many as there are (the counts end where the value does)
 * @param epoch changes with each new value: the counts start again
 */
export function useLineIndex(
  monitor: string,
  active: boolean,
  wanted: number,
  exact: boolean,
  epoch: number
): LineIndex {
  const [counts, setCounts] = useState<Counts>({ prefix: [0], complete: false });
  const [counting, setCounting] = useState(false);
  const [retry, setRetry] = useState(0);
  const pending = useRef<BmRequest | null>(null);

  // A new value, or the monitor lost its value: the counts are gone
  useEffect(() => {
    pending.current?.cancel();
    pending.current = null;
    setCounting(false);
    setCounts({ prefix: [0], complete: false });
  }, [monitor, active, epoch]);

  useEffect(() => {
    if (!active || counts.complete || pending.current) return;
    const have = counts.prefix.length - 1;
    if (have >= wanted) return;
    const blocks = Math.min(INDEX_CHUNK, wanted - have);
    let gone = false;
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const r = client.request(lineIndexId(monitor), undefined, have * 4, blocks * 4, {
        priority: PRIORITY,
      });
      pending.current = r;
      setCounting(true);
      r.result.then(
        w => {
          if (pending.current !== r) return;
          pending.current = null;
          setCounting(false);
          const view = new DataView(w.bytes.buffer, w.bytes.byteOffset, w.bytes.byteLength);
          setCounts(c => {
            if (c.prefix.length - 1 !== have) return c;
            const prefix = c.prefix.slice();
            for (let i = 0; i + 4 <= w.bytes.byteLength; i += 4) {
              prefix.push(prefix[prefix.length - 1] + view.getUint32(i, true));
            }
            // Fewer counts than asked: the value ends here
            const complete =
              w.bytes.byteLength < blocks * 4 ||
              (w.size !== null && (prefix.length - 1) * 4 >= w.size);
            return { prefix, complete };
          });
        },
        (e: unknown) => {
          if (pending.current !== r) return;
          pending.current = null;
          setCounting(false);
          // The engine restarted, or the value changed under the request: ask again
          if (e instanceof BmError && (e.code === 'engine-gone' || e.code === 'stale')) {
            setTimeout(() => setRetry(n => n + 1), e.code === 'stale' ? 20 : 100);
          }
        }
      );
    });
    return () => {
      gone = true;
    };
  }, [monitor, active, wanted, counts, retry]);

  // Unmount: nothing left pending
  useEffect(() => () => pending.current?.cancel(), []);

  const before = useCallback(
    (block: number) => (block < counts.prefix.length ? counts.prefix[block] : null),
    [counts]
  );
  const counted = counts.prefix.length - 1;
  const complete = counts.complete || (exact && counted >= wanted);
  return {
    before,
    counted,
    total: complete ? counts.prefix[counted] : null,
    counting,
  };
}
