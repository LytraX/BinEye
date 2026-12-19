/**
 * A query made from the tree (UI.md, "Queries from the tree"): a Query node wired
 * from the record a Tree monitor shows, its expression set, its field focused with the text
 * selected. When the sheet's frontmost node besides the Tree view (the one last clicked or dragged
 * before it: BitsMixer has no selection of its own) is a Query already wired from that record, it
 * gets the expression instead.
 *
 * *Query…* in the Tree view's bar always makes a new one (`fresh`), on the default
 * expression: the root of the record, its field focused.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { PortRef } from '@shared/domain/edges';
import { findFreeNear } from '@shared/domain/placement';
import { useSheetStore, type SheetState } from '@/bitsmixer/stores/sheet-store';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { sheetNodeRect } from '@/bitsmixer/stores/node-size';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { useQueryFieldFocus } from './query-field';

/** The room between the Tree monitor and the new node */
const GAP = 60;

/** What a Tree monitor's input is wired from */
export function treeSource(s: Pick<SheetState, 'edges'>, tree: string): PortRef | null {
  return s.edges.find(e => e.to.node === tree && e.to.port === MONITOR_IN)?.from ?? null;
}

/**
 * The Query node a query from this Tree monitor goes into: the frontmost node besides the Tree
 * view, when it's a Query wired from the same record; null: a new one
 */
export function queryTarget(
  s: Pick<SheetState, 'edges' | 'nodes' | 'zStack'>,
  tree: string
): string | null {
  const from = treeSource(s, tree);
  // The Tree view itself comes to the front as it's right-clicked: the node before it counts
  const others = s.zStack.filter(id => id !== tree);
  const front = others[others.length - 1];
  const node = s.nodes.find(n => n.id === front);
  if (!from || node?.kind !== 'op' || node.op !== QUERY_OP) return null;
  const into = s.edges.find(e => e.to.node === node.id && e.to.port === 'in');
  return into && into.from.node === from.node && into.from.port === from.port ? node.id : null;
}

/** Puts a query into the target Query node, or a new one; its id, or null when it couldn't */
export function addQuery(
  engine: Pick<NodeCanvasEngine, 'getNodeRect' | 'getContainerRect' | 'getViewport'> | null,
  tree: string,
  expression: string,
  opts: { fresh?: boolean } = {}
): string | null {
  const store = useSheetStore.getState();
  const from = treeSource(store, tree);
  if (!from) return null;
  let id = opts.fresh ? null : queryTarget(store, tree);
  if (!id) {
    const rectOf = (nid: string) => {
      const n = useSheetStore.getState().nodes.find(x => x.id === nid);
      return engine?.getNodeRect(nid) ?? (n ? sheetNodeRect(n) : null);
    };
    const size = estimatedSize({ kind: 'op', op: QUERY_OP });
    const treeNode = store.nodes.find(n => n.id === tree);
    const treeRect = rectOf(tree) ?? {
      x: treeNode?.x ?? 0,
      y: treeNode?.y ?? 0,
      width: 0,
      height: 0,
    };
    const existing = store.nodes.flatMap(n => rectOf(n.id) ?? []);
    const rect = engine?.getContainerRect();
    const view = engine?.getViewport();
    const within =
      rect && view
        ? {
            left: -view.x / view.zoom,
            top: -view.y / view.zoom,
            right: (rect.width - view.x) / view.zoom,
            bottom: (rect.height - view.y) / view.zoom,
          }
        : undefined;
    const at = findFreeNear(
      size,
      existing,
      { x: Math.round(treeRect.x + treeRect.width + GAP), y: Math.round(treeRect.y) },
      { within }
    );
    id = store.addNode({ kind: 'op', op: QUERY_OP }, at);
    if (!useSheetStore.getState().connect(from, { node: id, port: 'in' })) {
      useSheetStore.getState().removeNode(id);
      return null;
    }
  }
  useSheetStore.getState().setParam(id, 'expression', expression);
  useSheetStore.getState().bringToFront(id);
  useQueryFieldFocus.getState().focus(id);
  return id;
}
