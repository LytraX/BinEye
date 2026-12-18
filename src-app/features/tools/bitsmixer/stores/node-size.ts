/** A node's size and place before the canvas has measured it, with the sources as they are now */
import type { Rect } from '@shared/domain/placement';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useSourceStore } from './source-store';

export function sheetNodeSize(node: BmUiNode): { width: number; height: number } {
  const { sources } = useSourceStore.getState();
  return estimatedSize(node, { sourceOf: id => sources[id]?.ref });
}

export const sheetNodeRect = (node: BmUiNode): Rect => ({
  x: node.x,
  y: node.y,
  ...sheetNodeSize(node),
});
