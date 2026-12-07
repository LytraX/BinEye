/**
 * A list value in the page (UI.md, "Lists"): read through ordinary windows, never whole.
 * Its facts come from its last 64 bytes (the trailer, `list-value.ts`), and an item from its index
 * entry (16 bytes, or none for a stride) and a window of its range. What reads a list asks again
 * when the node's value key changes.
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import {
  entryOffset,
  itemRange,
  LIST_ENTRY,
  LIST_TRAILER,
  readListTrailer,
  type ListInfo,
} from '@shared/tools/bitsmixer/list-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useHeld } from '@/bitsmixer/stores/use-held';

/** How many bytes of an item a preview reads (the strip's line, a Tree row): a number item whole,
 * up to 1024 bits */
export const ITEM_PREVIEW = 132;

export interface ListItem {
  index: number;
  /** Its range in the list value (in its source's, too, when the list's `source` is set) */
  offset: number;
  length: number;
  /** Its first bytes (up to the length asked) */
  head: Uint8Array;
}

export interface ListFacts {
  info: ListInfo;
  /** The first item's range and first bytes, when there's one */
  first: ListItem | null;
}

export type ListState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'value'; facts: ListFacts }
  | { state: 'error'; error: BmErrorInfo };

function req(
  client: BmClient,
  node: string,
  port: string | undefined,
  offset: number,
  length: number,
  priority: number,
  signal?: AbortSignal
) {
  return client.request(node, port, offset, length, { priority, signal }).result;
}

/** A list's facts: its size first (a byte's window says it once it's complete), then the trailer */
export async function readListInfo(
  client: BmClient,
  node: string,
  port: string | undefined,
  priority = 2,
  signal?: AbortSignal
): Promise<ListInfo | null> {
  const head = await req(client, node, port, 0, 1, priority, signal);
  if (head.size === null || head.size < LIST_TRAILER) return null;
  const t = await req(client, node, port, head.size - LIST_TRAILER, LIST_TRAILER, priority, signal);
  return readListTrailer(t.bytes, head.size);
}

/** Item i: its range from its index entry (or the stride), and its first `length` bytes */
export async function readListItem(
  client: BmClient,
  node: string,
  port: string | undefined,
  info: ListInfo,
  i: number,
  length = ITEM_PREVIEW,
  priority = 2,
  signal?: AbortSignal
): Promise<ListItem | null> {
  let range = itemRange(info, i);
  const at = entryOffset(info, i);
  if (!range && at !== null) {
    const e = await req(client, node, port, at, LIST_ENTRY, priority, signal);
    range = itemRange(info, i, e.bytes);
  }
  if (!range) return null;
  const n = Math.min(length, range.length);
  const head =
    n > 0
      ? (await req(client, node, port, range.offset, n, priority, signal)).bytes
      : new Uint8Array(0);
  return { index: i, offset: range.offset, length: range.length, head };
}

/**
 * The facts of a node's list output (`port`; its first output when absent), while `active`: its
 * trailer and its first item. Asked again when the node's value key changes
 */
export function useListFacts(
  nodeId: string,
  port: string | undefined,
  active: boolean,
  /** Nothing new is asked while paused */
  paused = false
): ListState {
  const valueKey = useHeld(useValueKey(nodeId), paused);
  const [state, setState] = useState<ListState>({ state: 'idle' });
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active) {
      setState({ state: 'idle' });
      return;
    }
    let gone = false;
    setState(s => (s.state === 'value' ? s : { state: 'running' }));
    void runtime.ensureClient().then(async client => {
      try {
        const info = await readListInfo(client, nodeId, port);
        if (gone) return;
        if (!info) {
          setState({ state: 'error', error: { key: 'engine.errors.listInvalid', values: {} } });
          return;
        }
        const first = info.count > 0 ? await readListItem(client, nodeId, port, info, 0) : null;
        if (!gone) setState({ state: 'value', facts: { info, first } });
      } catch (e) {
        if (gone || !(e instanceof BmError)) return;
        if (e.code === 'engine-gone') {
          setTimeout(() => {
            if (!gone) setRetry(n => n + 1);
          }, 100);
          return;
        }
        if (e.code !== 'op-error' && e.code !== 'refused') return;
        setState({
          state: 'error',
          error: { key: e.key ?? 'engine.errors.ioError', values: e.values ?? {}, node: e.node },
        });
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, port, active, valueKey, retry]);
  return state;
}
