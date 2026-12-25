/** A record's facts (record/record-facts.ts) read from the engine for a strip or a view */
import { useEffect, useState } from 'react';
import { TRAILER_SIZE } from '@shared/tools/bitsmixer/record/record';
import {
  FACTS_TAIL,
  recordFactsOf,
  type RecordFacts,
} from '@shared/tools/bitsmixer/record/record-facts';
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useHeld } from '@/bitsmixer/stores/use-held';
import { useOutputRead } from './use-wired-source';

const PRIORITY = 10;

/**
 * The facts of the record a node gives, read once its size is known and again with each new
 * value; null while they aren't known, or when the value isn't a record. `port`: another output
 * than the node's first (Detect encoding's Candidates, Find bytes' Matches), whose
 * size is its own, learnt by its own window; before, the first output was read whatever port was
 * wired, so a Text view on Candidates read Encoding's 5 bytes and said "Reading…" for ever
 */
export function useRecordFacts(
  node: string | null,
  enabled: boolean,
  query: boolean,
  port?: string,
  /** Nothing new is asked while paused */
  paused = false
): RecordFacts | null {
  const result = useHeld(
    useEngineStore(s => (node ? s.results[node] : undefined)),
    paused
  );
  const firstSize = enabled && result && !result.error ? result.size : null;
  const read = useOutputRead(node, port);
  const ready = enabled && !!result && (port === undefined ? !result.error : read === 'own');
  const [facts, setFacts] = useState<{ key: unknown; facts: RecordFacts | null }>({
    key: null,
    facts: null,
  });
  /** Bumped to ask again: the engine restarted, or an edit made the read stale */
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!node || !ready) return;
    if (port === undefined && (firstSize === null || firstSize < TRAILER_SIZE)) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        // The port's own size: a window of its start says it once the value is complete
        const size =
          port === undefined
            ? (firstSize as number)
            : (await client.request(node, port, 0, 1, { priority: PRIORITY }).result).size;
        if (gone || size === null || size < TRAILER_SIZE) return;
        const from = Math.max(0, size - FACTS_TAIL);
        const w = await client.request(node, port, from, size - from, { priority: PRIORITY })
          .result;
        if (!gone) setFacts({ key: result, facts: recordFactsOf(w.bytes, size, query) });
      } catch (error) {
        if (!gone && isRetryable(error)) {
          setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
        }
        // No value (an error, a new one on its way): the strip or the view says why
      }
    });
    return () => {
      gone = true;
    };
    // result: a new value (a new generation of the same size too)
  }, [node, port, ready, firstSize, query, result, retry]);

  return facts.key === result && ready ? facts.facts : null;
}
