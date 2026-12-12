/**
 * A Diff monitor's status in the store, from its hidden diffs'.
 */
import { currentSheet } from '@/bitsmixer/stores/sheet-store';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { EngineScope } from '@/bitsmixer/stores/open-chain';
import type { BmGraph, BmNodeStatus } from '@shared/tools/bitsmixer/client/types';
import { diffRunIds } from '@shared/tools/bitsmixer/projection/diff';

/** Which of a Diff monitor's diffs' states its node shows, first first: the one at work */
const DIFF_STATE_ORDER: readonly string[] = [
  'running',
  'error',
  'cancelled',
  'waiting',
  'partial',
  'cut',
  'done',
];

/**
 * A Diff monitor's status: its diffs' (`diffRunIds`, the line diff and the byte diff, one of them
 * gated off in Auto), the one at work first; null when none of them has one
 */
export function diffMonitorStatus(
  monitor: string,
  of: (id: string) => BmNodeStatus | undefined
): BmNodeStatus | null {
  let best: BmNodeStatus | null = null;
  const rank = (s: BmNodeStatus) => {
    const i = DIFF_STATE_ORDER.indexOf(s.state);
    return i < 0 ? DIFF_STATE_ORDER.length : i;
  };
  for (const id of diffRunIds(monitor)) {
    const s = of(id);
    if (s && (!best || rank(s) < rank(best))) best = s;
  }
  return best;
}

/** The graph's nodes the shown sheet's ids name: its own, or inside an instance the version shown's */
export function shownNodes(
  graph: BmGraph,
  scope: Pick<EngineScope, 'prefix' | 'inner'>
): Readonly<Record<string, unknown>> | undefined {
  if (!scope.prefix) return graph.nodes;
  return scope.inner ? graph.chains?.[scope.inner.hash]?.nodes : undefined;
}

/**
 * Forgets the status of each of a Diff's diffs that left the graph (its mode changed, an input
 * unwired mid-run): the node's status is then its remaining diffs' own, and goes when none is
 * left. `nodes` are the graph's nodes under the shown sheet's ids (a definition's, inside an
 * instance)
 */
export function clearGoneDiffs(nodes: Readonly<Record<string, unknown>>): void {
  const store = useEngineStore.getState();
  const gone: string[] = [];
  const remaining: Record<string, BmNodeStatus> = {};
  for (const n of currentSheet().nodes) {
    if (n.kind !== 'monitor.diff') continue;
    const ids = diffRunIds(n.id);
    const left = ids.filter(id => !(id in nodes));
    if (!left.length) continue;
    if (left.length < ids.length && !left.some(id => id in store.status || id in store.cancelled))
      continue;
    gone.push(n.id, ...left);
    const s = diffMonitorStatus(n.id, id => (left.includes(id) ? undefined : store.status[id]));
    if (s) remaining[n.id] = s;
  }
  if (!gone.length) return;
  store.clearStatus(gone);
  if (Object.keys(remaining).length) store.mergeStatus(remaining, store.generation);
}

/**
 * The engine's statuses with each Diff monitor's own added: its run is its hidden diffs' (its
 * node shows the ring, Cancel, an error). A status asked before a diff left the graph can come
 * after it: that diff isn't running any more, so its status is dropped. `shown` are the graph's
 * nodes under the shown sheet's ids, as in `clearGoneDiffs`
 */
export function withDiffStatuses(
  given: Record<string, BmNodeStatus>,
  known: Readonly<Record<string, BmNodeStatus>>,
  shown: Readonly<Record<string, unknown>> | undefined
): Record<string, BmNodeStatus> {
  let nodes = given;
  const gone = (id: string) => !!shown && !(id in shown);
  for (const n of currentSheet().nodes) {
    if (n.kind !== 'monitor.diff' || given[n.id]) continue;
    const ids = diffRunIds(n.id);
    for (const id of ids) {
      if (!given[id] || !gone(id)) continue;
      if (nodes === given) nodes = { ...given };
      delete nodes[id];
    }
    if (!ids.some(id => nodes[id])) continue;
    const s = diffMonitorStatus(n.id, id => nodes[id] ?? (gone(id) ? undefined : known[id]));
    if (!s) continue;
    if (nodes === given) nodes = { ...given };
    nodes[n.id] = s;
  }
  return nodes;
}
