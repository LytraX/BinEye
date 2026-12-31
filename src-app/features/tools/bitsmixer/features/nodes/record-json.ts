/**
 * A record's JSON (UI.md, "A record's preview and a Text view on a record"): the
 * start and the size of the hidden Format JSON the page puts on each record output
 * (projection/hidden-ids.ts, `recordJsonId`). The strip's preview shows it, never the record's own
 * bytes, which are its input and then its index (Detect encoding's Candidates showed its input
 * followed by its members' block). XML and HTML have no single JSON form: there Format JSON
 * refuses, and the record is said in its own words instead.
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { HEAD_BYTES } from '@/bitsmixer/engine/strip-sizes';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { recordJsonId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useHeld } from '@/bitsmixer/stores/use-held';
import { useIsLate, useIsOld } from './use-is-late';

export type RecordJson =
  /** Not asked, or on its way */
  | { state: 'pending' }
  /** Its first bytes and its size (null while a prefix) */
  | { state: 'value'; head: Uint8Array; size: number | null; known: number }
  /** Format JSON refused it (an XML or HTML tree), or the record has an error of its own */
  | { state: 'refused'; key: string };

const PENDING: RecordJson = { state: 'pending' };

/** The JSON of the record a node's port gives (`node` and `port`: its engine end) */
export function useRecordJson(
  node: string | null,
  port: string | null,
  /** Nothing new is asked while paused */
  paused = false,
  /** The last value's stays for a moment, `isOld` once it's shown as old */
  keepsLast = false
): RecordJson & { isOld?: boolean } {
  const ensureClient = useViewClient();
  const id = node && port ? recordJsonId(node, port) : null;
  const key = useHeld(useValueKey(id), paused);
  const [json, setJson] = useState<{ id: string | null; key: unknown; value: RecordJson }>({
    id: null,
    key: undefined,
    value: PENDING,
  });
  // Once the strip has given it up, it isn't there again beside the next value
  useEffect(() => {
    if (!id) setJson(last => (last.id === null ? last : { ...last, id: null }));
  }, [id]);
  useEffect(() => {
    if (!id || key === undefined) return;
    let gone = false;
    void ensureClient().then(async client => {
      try {
        const w = await client.request(id, 'out', 0, HEAD_BYTES, { priority: 2 }).result;
        if (!gone) {
          setJson({
            id,
            key,
            value: {
              state: 'value',
              head: w.bytes.slice(0, HEAD_BYTES),
              size: w.size,
              known: w.bytes.byteLength,
            },
          });
        }
      } catch (e) {
        if (gone) return;
        // An edit made it stale, or a cancel: the next key asks again
        if (e instanceof BmError && (e.code === 'stale' || e.code === 'cancelled')) return;
        const k = e instanceof BmError ? (e.key ?? e.code) : 'error';
        setJson({ id, key, value: { state: 'refused', key: k } });
      }
    });
    return () => {
      gone = true;
    };
  }, [id, key, ensureClient]);
  const isCurrent = json.id === id && json.key === key;
  const isKept = keepsLast && id !== null && json.id === id;
  const isLate = useIsLate(isCurrent || !isKept);
  const isOld = useIsOld(isCurrent || !isKept);
  if (isCurrent) return json.value;
  return isKept && !isLate ? { ...json.value, isOld } : PENDING;
}
