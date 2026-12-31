/**
 * A list value in the page (UI.md, "Lists"): read through ordinary windows, never whole.
 * Its facts come from its last 64 bytes (the trailer, `list-value.ts`), and an item from its index
 * entry (16 bytes, or none for a stride) and a window of its range. What reads a list asks again
 * when the node's value key changes.
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import type { ListInfo } from '@shared/tools/bitsmixer/list-value';
import { useViewClient } from '@/bitsmixer/features/secrets/view-shows';
import { shownErrorNode } from '@/bitsmixer/engine/scoped-client';
import { engineScope } from '@/bitsmixer/stores/open-chain';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useHeld } from '@/bitsmixer/stores/use-held';
import { readListInfo, readListItem, type ListItem } from '@shared/tools/bitsmixer/list-read';

export interface ListFacts {
  info: ListInfo;
  /** The first item's range and first bytes, when there's one */
  first: ListItem | null;
  /** The value they're of (`listValue`): while a changed one is read, the last one's stay */
  of: string;
}

/** Names a list value: its node and port, and the node's value key */
export const listValue = (node: string, port: string | undefined, key: string | undefined) =>
  JSON.stringify([node, port ?? null, key ?? null]);

export type ListState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'value'; facts: ListFacts }
  | { state: 'error'; error: BmErrorInfo };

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
  const ensureClient = useViewClient();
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
    void ensureClient().then(async client => {
      try {
        const info = await readListInfo(client, nodeId, port);
        if (gone) return;
        if (!info) {
          setState({ state: 'error', error: { key: 'engine.errors.listInvalid', values: {} } });
          return;
        }
        const first = info.count > 0 ? await readListItem(client, nodeId, port, info, 0) : null;
        if (!gone)
          setState({
            state: 'value',
            facts: { info, first, of: listValue(nodeId, port, valueKey) },
          });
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
          error: {
            key: e.key ?? 'engine.errors.ioError',
            values: e.values ?? {},
            node: shownErrorNode(engineScope().prefix, e.node),
          },
        });
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, port, active, valueKey, retry, ensureClient]);
  return state;
}
