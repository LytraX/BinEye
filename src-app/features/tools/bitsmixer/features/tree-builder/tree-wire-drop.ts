import type { useTranslation } from 'react-i18next';
import type { ConnectionDrop } from '@features/node-canvas/canvas/node-canvas';
import { WIRE_DROP_CELL } from '@features/node-canvas/components/wire-cell';
import { TREE_ROOT, treeOutline, treePorts } from '@shared/tools/bitsmixer/projection/tree-rows';
import { editTreeRows, treeAddProblem, type TreeEdit } from '@/bitsmixer/stores/tree-edits';
import { useRowSelection } from '@/bitsmixer/stores/row-selection';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { outputTypeOf } from '@/bitsmixer/stores/ports';
import { outputLabel } from '../nodes/node-look';

/** A Tree cell creates its receiving port in the same edit as its wire. */
export function dropOnTree(
  drop: ConnectionDrop,
  t: ReturnType<typeof useTranslation>['t'],
  refuseHere: (text: string, anchor: Element) => void
): boolean {
  if (!(drop.releaseTarget instanceof Element)) return false;
  const released = drop.releaseTarget;
  const list = released.closest('[data-bm-tree-rows]');
  const id = list?.closest('[data-bm-tree-node]')?.getAttribute('data-bm-tree-node');
  if (!id) return false;
  const row = released.closest('[data-bm-tree-row]')?.getAttribute('data-bm-tree-row');
  const append = !row || row === TREE_ROOT;
  const zone = released.closest('[' + WIRE_DROP_CELL + ']');
  const cell = zone?.getAttribute(WIRE_DROP_CELL);
  if (!append && cell !== 'name' && cell !== 'value') return false;

  const store = useSheetStore.getState();
  const tree = store.nodes.find(node => node.id === id);
  const source = store.nodes.find(node => node.id === drop.from.node);
  if (tree?.kind !== 'tree' || !source) return true;
  const refuse = (key: string) =>
    refuseHere(t('tools.bitsmixer.nodes.treeBuilder.' + key), zone ?? released);
  const type = outputTypeOf(store, drop.from);
  if (!append && cell === 'name' && type !== 'bytes' && type !== 'text' && type !== 'any') {
    refuse('wireKeyType');
    return true;
  }
  const edit: TreeEdit = append
    ? { action: 'addTreeRow', parent: TREE_ROOT, inputName: outputLabel(source, drop.from.port) }
    : { action: 'wireTreeCell', row, cell: cell === 'name' ? 'name' : 'value' };
  const limit = append
    ? treeAddProblem(treeOutline(tree.rows)[0], tree.rows.length, treePorts(tree.rows).length)
    : !editTreeRows(tree.rows, edit)
      ? 'slots'
      : undefined;
  if (limit) {
    refuse('limits.' + limit);
    return true;
  }
  const result = store.editTree(id, edit, drop);
  if (result?.selected) useRowSelection.getState().selectRow(id, result.selected);
  else refuse('wireRefused');
  return true;
}
