import type { useTranslation } from 'react-i18next';
import type { ConnectionDrop } from '@features/node-canvas/canvas/node-canvas';
import { WIRE_DROP_CELL } from '@features/node-canvas/components/wire-cell';
import { isList } from '@shared/tools/bitsmixer/list-types';
import {
  TREE_ROOT,
  treeOutline,
  treePorts,
  treeSockets,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import { treeAddProblem, type TreeEdit } from '@/bitsmixer/stores/tree-edits';
import { useRowSelection } from '@/bitsmixer/stores/row-selection';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { inputAcceptsWire } from '@/bitsmixer/stores/ports';
import { outputTypeOf, portOf } from '@shared/tools/bitsmixer/edit/wires';
import { outputLabel } from '../nodes/node-look';

/** A Tree cell creates its receiving port in the same edit as its wire. */
export function dropOnTree(
  drop: ConnectionDrop,
  t: ReturnType<typeof useTranslation>['t'],
  refuseHere: (text: string, anchor: Element) => void
): boolean {
  const released = drop.releaseTarget instanceof Element ? drop.releaseTarget : null;
  const list = released?.closest('[data-bm-tree-rows]');
  const id =
    drop.to?.node ?? list?.closest('[data-bm-tree-node]')?.getAttribute('data-bm-tree-node');
  if (!id) return false;

  const store = useSheetStore.getState();
  const tree = store.nodes.find(node => node.id === id);
  const source = store.nodes.find(node => node.id === drop.from.node);
  if (tree?.kind !== 'tree') return false;
  if (!source) return true;
  const outline = treeOutline(tree.rows);
  const hit = drop.to && treeSockets(outline).find(port => port.id === drop.to?.port);
  const row = drop.to
    ? hit?.row
    : released?.closest('[data-bm-tree-row]')?.getAttribute('data-bm-tree-row');
  if (drop.to && !hit) return false;
  const append = !row || row === TREE_ROOT;
  const zone = released?.closest('[' + WIRE_DROP_CELL + ']');
  const cell = hit ? hit.role : zone?.getAttribute(WIRE_DROP_CELL);
  if (!append && cell !== 'name' && cell !== 'value') return false;
  const refuse = (key: string) => {
    const anchor = (drop.to ? released?.closest('[data-point-id]') : zone) ?? released;
    if (anchor) refuseHere(t('tools.bitsmixer.nodes.treeBuilder.' + key), anchor);
  };

  const position = outline.find(entry => entry.row.id === row);
  if (!append && cell === 'value' && position?.childCount) {
    refuse('wireContainer');
    return true;
  }
  const port = !append && portOf(tree, row + ':' + cell);
  const type = outputTypeOf(store, drop.from);
  if (port && cell === 'name' && type !== 'any' && !inputAcceptsWire(port, type)) {
    refuse(port.scalarOnly && isList(type) ? 'wireKeyType' : 'wireKeyScalarType');
    return true;
  }
  const edit: TreeEdit = append
    ? { action: 'addTreeRow', parent: TREE_ROOT, inputName: outputLabel(source, drop.from.port) }
    : { action: 'wireTreeCell', row, cell: cell === 'name' ? 'name' : 'value' };
  const limit = append
    ? treeAddProblem(outline[0], tree.rows.length, treePorts(tree.rows).length)
    : port && port.atTreeSlotLimit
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
