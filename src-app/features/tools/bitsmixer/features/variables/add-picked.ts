import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { askEditorFocus } from '@/bitsmixer/features/input-editor/editor-place';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

/** A node picked in a list, onto the sheet. A new group's first name is ready to be typed */
export function addPicked(node: NewNode, at: { x: number; y: number }): void {
  const id = useSheetStore.getState().addNode(node, at);
  if (id && node.kind === 'variables' && !node.group) askEditorFocus(id, 'node');
}
