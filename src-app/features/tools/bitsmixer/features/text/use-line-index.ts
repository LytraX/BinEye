/**
 * The text monitor's line numbers (UI.md, "The text monitor's line index"): the newlines in each
 * 64 KiB block, counted by the engine (the hidden op `<monitor>~lines`, projection/hidden-ids.ts) and
 * read here as 4 bytes a block, never the value itself. Asked in order from block 0, 1024 blocks
 * (64 MiB of the value) a request, up to the blocks `wanted`; a new value starts again, and so does
 * the same one read in another encoding, whose newlines are other bytes. Until a
 * block's count before it is known, its lines show byte offsets instead (`before` is null). The
 * requests are shared reads (engine/shared-reads.ts): a monitor shown on the canvas and in the
 * sidebar asks each chunk of counts once, and a chunk already answered is kept.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmRequest } from '@shared/tools/bitsmixer/client/types';
import { lineIndexId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { forgetWindow, sharedRequest } from '@/bitsmixer/engine/shared-reads';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useHeld } from '@/bitsmixer/stores/use-held';
import { INDEX_CHUNK } from '@shared/tools/bitsmixer/line-index';

const PRIORITY = 4;
/** Times a short answer for a value of known size is asked again (the index not wired yet) */
const SHORT_RETRIES = 5;
const SHORT_RETRY_MS = 200;

/**
 * Whether an answer of `got` block counts, to a request for `asked` from block `have`, ends the
 * counts. Fewer than asked ends them when the value's size isn't known (a stream ends there); when
 * it is (`wanted` blocks in all), an answer that stops before them says the index had no value to
 * count (an unwired one's empty answer would read as "1 line"), not that the
 * value ends
 */
export function answerEnds(
  have: number,
  asked: number,
  got: number,
  exact: boolean,
  wanted: number
): 'more' | 'end' | 'short' {
  if (got >= asked) return 'more';
  if (exact && have + got < wanted) return 'short';
  return 'end';
}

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
  /** What they're of, the index's value key: nothing is asked from another one's counts */
  key: string | undefined;
  /** prefix[b]: newlines before block b; prefix.length - 1 blocks counted */
  prefix: number[];
  complete: boolean;
}

/**
 * @param monitor the text monitor's id (its index is `<id>~lines`)
 * @param active the monitor has a value in the engine
 * @param wanted how many blocks to count: the value's own when its size is known (`exact`), else
 *   as many as there are (the counts end where the value does)
 * @param paused no more counting for now; what's counted stays
 */
export function useLineIndex(
  monitor: string,
  active: boolean,
  wanted: number,
  exact: boolean,
  paused = false
): LineIndex {
  const ensureClient = useViewClient();
  const key = useHeld(useValueKey(lineIndexId(monitor)), paused);
  const [counts, setCounts] = useState<Counts>({ key, prefix: [0], complete: false });
  const [counting, setCounting] = useState(false);
  const [retry, setRetry] = useState(0);
  const pending = useRef<BmRequest | null>(null);
  const shortTries = useRef(0);

  // A new value, or the monitor lost its value: the counts are gone
  useEffect(() => {
    pending.current?.cancel();
    pending.current = null;
    shortTries.current = 0;
    setCounting(false);
    setCounts({ key, prefix: [0], complete: false });
  }, [monitor, active, key]);

  useEffect(() => {
    const have = counts.prefix.length - 1;
    // Counts that ended before the value's size was known, short of it: counted on from there
    const ended = counts.complete && !(exact && have < wanted);
    if (!active || paused || counts.key !== key || ended || pending.current) return;
    if (have >= wanted) return;
    const blocks = Math.min(INDEX_CHUNK, wanted - have);
    let gone = false;
    void ensureClient().then(client => {
      if (gone) return;
      // Through the shared reads: the monitor on the canvas and in the sidebar count once
      const r = sharedRequest(client, lineIndexId(monitor), undefined, have * 4, blocks * 4, {
        priority: PRIORITY,
      });
      pending.current = r;
      setCounting(true);
      r.result.then(
        w => {
          if (pending.current !== r) return;
          pending.current = null;
          const view = new DataView(w.bytes.buffer, w.bytes.byteOffset, w.bytes.byteLength);
          const got = Math.floor(w.bytes.byteLength / 4);
          // More to count: the next request follows at once, and the bar keeps saying so (it
          // never goes blank between two chunks of a large value)
          const more = got >= blocks && have + got < wanted;
          if (!more) setCounting(false);
          if (answerEnds(have, blocks, got, exact, wanted) === 'short') {
            // Counted later, or never: no total meanwhile, never a wrong one. The answer isn't
            // kept for the next ask, which has to reach the engine
            forgetWindow(client, lineIndexId(monitor), undefined, have * 4, blocks * 4, {
              priority: PRIORITY,
            });
            if (shortTries.current++ < SHORT_RETRIES) {
              setTimeout(() => setRetry(n => n + 1), SHORT_RETRY_MS);
            }
            return;
          }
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
            return { ...c, prefix, complete };
          });
        },
        (e: unknown) => {
          if (pending.current !== r) return;
          pending.current = null;
          setCounting(false);
          // The engine restarted, or the value changed under the request, or the engine hasn't the
          // index yet (a Text view's Auto adds it once it has its answer): ask again
          if (
            e instanceof BmError &&
            (e.code === 'engine-gone' ||
              e.code === 'stale' ||
              e.key === 'engine.errors.graphUnknownNode')
          ) {
            setTimeout(() => setRetry(n => n + 1), e.code === 'engine-gone' ? 100 : 20);
          }
        }
      );
    });
    return () => {
      gone = true;
    };
  }, [monitor, active, paused, wanted, exact, key, counts, retry, ensureClient]);

  // Unmount: nothing left pending
  useEffect(() => () => pending.current?.cancel(), []);

  const before = useCallback(
    (block: number) => (block < counts.prefix.length ? counts.prefix[block] : null),
    [counts]
  );
  const counted = counts.prefix.length - 1;
  const complete = exact ? counted >= wanted : counts.complete;
  return {
    before,
    counted,
    total: complete ? counts.prefix[counted] : null,
    counting,
  };
}
