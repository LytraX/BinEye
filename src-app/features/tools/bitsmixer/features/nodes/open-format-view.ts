/**
 * A format badge's *Open as format view*: Read format, its Format set to the badge's format (not
 * Detected), wired from the badge's output, and a Tree view wired to its fields. Each goes where
 * no node is (measured where drawn, estimated where not, the first counted when the second is
 * placed), in view when there's room. One undo step removes both.
 */
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { findFreeNear } from '@shared/domain/placement';
import { readFormatId, type OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { MONITOR_IN } from '@shared/tools/bitsmixer/projection/sheet';
import { nameHistoryEdit } from '@/bitsmixer/stores/history-hint';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';

export const FORMAT_READ = 'parse.format.read';
/** The room between the nodes, left to right */
const GAP = 60;
/**
 * Read format as drawn (its input, the Format row and three outputs: 226 px), taller than an op's
 * estimate, so the Tree view placed after it isn't put over its lower rows
 */
const READER_HEIGHT = 240;

/**
 * Read format's Format value for the first of `formatIds` (a detection's ids, nearest first) that
 * has a description, or null when none has
 */
export function formatViewParams(
  ops: readonly OpSpec[],
  formatIds: readonly string[]
): Record<string, string> | null {
  const op = ops.find(o => o.id === FORMAT_READ);
  for (const id of formatIds) {
    const read = op?.reads?.find(r => readFormatId(r) === id);
    if (read !== undefined && typeof read !== 'string')
      return { ...read.params } as Record<string, string>;
  }
  return null;
}

/** Adds and wires the two nodes; the Tree view's id, or null when a wire was refused */
export function openFormatView(
  engine: NodeCanvasEngine,
  from: { node: string; port: string },
  params: Record<string, string>
): string | null {
  const store = useSheetStore.getState();
  nameHistoryEdit('openFormatView');
  const rectOf = (id: string) => {
    const n = useSheetStore.getState().nodes.find(x => x.id === id);
    return engine.getNodeRect(id) ?? (n ? { x: n.x, y: n.y, ...estimatedSize(n) } : null);
  };
  const source = rectOf(from.node);
  if (!source) return null;
  const occupied = store.nodes.flatMap(n => rectOf(n.id) ?? []);
  const rect = engine.getContainerRect();
  const view = engine.getViewport();
  const within = rect
    ? {
        left: -view.x / view.zoom,
        top: -view.y / view.zoom,
        right: (rect.width - view.x) / view.zoom,
        bottom: (rect.height - view.y) / view.zoom,
      }
    : undefined;
  const reader: NewNode = { kind: 'op', op: FORMAT_READ, params };
  const estimate = estimatedSize(reader);
  const readerSize = { ...estimate, height: Math.max(estimate.height, READER_HEIGHT) };
  const readerAt = findFreeNear(
    readerSize,
    occupied,
    { x: Math.round(source.x + source.width + GAP), y: Math.round(source.y) },
    { within }
  );
  const tree: NewNode = { kind: 'monitor.tree' };
  const treeSize = estimatedSize(tree);
  const treeAt = findFreeNear(
    treeSize,
    [...occupied, { ...readerAt, ...readerSize }],
    { x: Math.round(readerAt.x + readerSize.width + GAP), y: Math.round(readerAt.y) },
    { within }
  );
  const readerId = store.addNode(reader, readerAt);
  const treeId = useSheetStore.getState().addNode(tree, treeAt);
  const s = useSheetStore.getState();
  if (
    !s.connect(from, { node: readerId, port: 'in' }) ||
    !s.connect({ node: readerId, port: 'fields' }, { node: treeId, port: MONITOR_IN })
  ) {
    s.removeNode(treeId);
    s.removeNode(readerId);
    return null;
  }
  s.bringToFront(readerId);
  s.bringToFront(treeId);
  return treeId;
}
