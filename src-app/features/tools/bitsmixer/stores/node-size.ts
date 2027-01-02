/** A node's size and place before the canvas has measured it, with the sources as they are now */
import type { Rect } from '@shared/domain/placement';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isAfterRequest } from '@shared/tools/bitsmixer/projection/request-press';
import { wiredAt } from '@shared/tools/bitsmixer/param-rows';
import { useSheetStore } from './sheet-store';
import { useSourceStore } from './source-store';

export function sheetNodeSize(
  node: BmUiNode,
  edges: readonly BmEdge[] = useSheetStore.getState().edges
): { width: number; height: number } {
  const { sources } = useSourceStore.getState();
  return estimatedSize(node, {
    sourceOf: id => sources[id]?.ref,
    wired: wiredAt(edges, node.id),
    isAfter: isAfterRequest({ nodes: useSheetStore.getState().nodes, edges }, node),
  });
}

export const sheetNodeRect = (node: BmUiNode, edges?: readonly BmEdge[]): Rect => ({
  x: node.x,
  y: node.y,
  ...sheetNodeSize(node, edges),
});
