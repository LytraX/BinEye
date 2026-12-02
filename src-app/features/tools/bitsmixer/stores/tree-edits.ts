import { nanoid } from 'nanoid';
import {
  TREE_DEPTH_MAX,
  TREE_ROWS_MAX,
  TREE_SLOTS_MAX,
  treeChildren,
  treeContainer,
  treeOutline,
  treePorts,
  validTreeRows,
  type TreeLimit,
  type TreeRow,
  type TreeRowPosition,
} from '@shared/tools/bitsmixer/projection/tree-rows';

export type TreeEdit =
  | { action: 'addTreeRow'; parent: string; after?: string }
  | { action: 'duplicateTreeRow' | 'removeTreeRow'; row: string }
  | { action: 'moveTreeRow'; row: string; parent: string; index: number }
  | { action: 'setTreeKind'; row: string; kind: TreeRow['kind'] }
  | {
      action: 'setTreeName' | 'setTreeValue' | 'setTreeRule';
      row: string;
      fields: Partial<
        Pick<TreeRow, 'name' | 'wiredName' | 'value' | 'bytes' | 'missing' | 'perItem'>
      >;
    }
  | { action: 'layOutTree'; rows: TreeRow[] };

export function treeAddProblem(
  target: TreeRowPosition,
  rowCount: number,
  slotCount: number
): TreeLimit | 'templateChild' | undefined {
  if (target.depth >= TREE_DEPTH_MAX) return 'depth';
  if (target.row.perItem) return 'templateChild';
  if (rowCount >= TREE_ROWS_MAX) return 'rows';
  if (slotCount >= TREE_SLOTS_MAX) return 'slots';
}

function freeName(siblings: readonly TreeRow[]): string {
  const used = new Set(siblings.filter(row => !row.wiredName).map(row => row.name));
  if (!used.has('field')) return 'field';
  let suffix = 2;
  while (used.has(`field${suffix}`)) suffix++;
  return `field${suffix}`;
}

function insert(
  rows: readonly TreeRow[],
  row: TreeRow,
  siblings: readonly TreeRow[],
  index: number
): TreeRow[] {
  const next = [...rows];
  const before = siblings[index];
  next.splice(before ? next.indexOf(before) : next.length, 0, row);
  return next;
}

function descendants(row: string, children: ReadonlyMap<string, TreeRow[]>): TreeRow[] {
  return (children.get(row) ?? []).flatMap(child => [child, ...descendants(child.id, children)]);
}

function withValidTemplates(rows: TreeRow[]): TreeRow[] {
  const children = treeChildren(rows);
  return rows.map(row =>
    row.perItem && children.get(row.id)?.length !== 1 ? { ...row, perItem: undefined } : row
  );
}

/** Apply an outline edit as a unit, so invalid moves and edits never remove a wire. */
export function editTreeRows(
  rows: TreeRow[],
  edit: TreeEdit
): { rows: TreeRow[]; selected?: string } | undefined {
  if (edit.action === 'layOutTree')
    return validTreeRows(edit.rows) ? { rows: edit.rows } : undefined;

  const byId = new Map(rows.map(row => [row.id, row]));
  const children = treeChildren(rows);
  let next: TreeRow[];
  let selected: string | undefined;
  const replace = (row: TreeRow) => rows.map(old => (old.id === row.id ? row : old));

  if (edit.action === 'addTreeRow') {
    const target = treeOutline(rows).find(({ row }) => row.id === edit.parent);
    if (
      !target ||
      !treeContainer(target.row.kind) ||
      treeAddProblem(target, rows.length, treePorts(rows).length)
    )
      return;
    const parent = target.row;
    const siblings = children.get(parent.id) ?? [];
    const after = edit.after ? siblings.findIndex(row => row.id === edit.after) : -1;
    if (edit.after && after < 0) return;
    const row: TreeRow = {
      id: nanoid(),
      parent: parent.id,
      kind: 'text',
      value: '',
      ...(parent.kind === 'object' ? { name: freeName(siblings) } : {}),
    };
    next = insert(rows, row, siblings, after < 0 ? siblings.length : after + 1);
    selected = row.id;
  } else {
    const row = byId.get(edit.row);
    if (!row) return;
    const branch = () => descendants(row.id, children);
    const remove = (rowsToRemove: readonly TreeRow[]) => {
      const gone = new Set(rowsToRemove);
      return rows.filter(r => !gone.has(r));
    };
    switch (edit.action) {
      case 'removeTreeRow':
        if (row.parent === null) return;
        next = withValidTemplates(remove([row, ...branch()]));
        selected = row.parent;
        break;
      case 'duplicateTreeRow': {
        if (row.parent === null || byId.get(row.parent)?.perItem) return;
        const originals = [row, ...branch()];
        const ids = new Map(originals.map(r => [r.id, nanoid()]));
        const copies = originals.map(r => ({
          ...r,
          id: ids.get(r.id) ?? r.id,
          parent: r.parent === null ? null : (ids.get(r.parent) ?? r.parent),
        }));
        const siblings = children.get(row.parent) ?? [];
        next = [
          ...insert(rows, copies[0], siblings, siblings.indexOf(row) + 1),
          ...copies.slice(1),
        ];
        selected = copies[0].id;
        break;
      }
      case 'moveTreeRow': {
        const parent = byId.get(edit.parent);
        if (!row.parent || !parent || !treeContainer(parent.kind)) return;
        if (row === parent || branch().includes(parent)) return;
        if (parent.perItem && row.parent !== parent.id) return;
        const siblings = children.get(parent.id) ?? [];
        if (row.parent === parent.id && edit.index === siblings.indexOf(row)) return;
        const others = siblings.filter(r => r !== row);
        if (edit.index < 0 || edit.index > others.length) return;
        const moved = { ...row, parent: parent.id };
        if (parent.kind === 'object' && !moved.wiredName && moved.name === undefined)
          moved.name = freeName(others);
        next = withValidTemplates(insert(remove([row]), moved, others, edit.index));
        selected = row.id;
        break;
      }
      case 'setTreeKind': {
        if (row.kind === edit.kind || (!row.parent && !treeContainer(edit.kind))) return;
        const changed: TreeRow = {
          ...row,
          kind: edit.kind,
          value:
            edit.kind === 'text'
              ? ''
              : edit.kind === 'number'
                ? '0'
                : edit.kind === 'bool'
                  ? false
                  : undefined,
          perItem: undefined,
        };
        next = treeContainer(edit.kind)
          ? replace(changed)
          : remove(branch()).map(r => (r === row ? changed : r));
        break;
      }
      default: {
        if (
          Object.entries(edit.fields).every(([key, value]) => row[key as keyof TreeRow] === value)
        )
          return;
        next = replace({ ...row, ...edit.fields });
      }
    }
  }
  if (!validTreeRows(next)) return;
  return { rows: next, selected };
}
