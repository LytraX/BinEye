import { nanoid } from 'nanoid';
import {
  TREE_DEPTH_MAX,
  TREE_ROWS_MAX,
  TREE_SLOTS_MAX,
  treeChildren,
  treeContainer,
  treeOutline,
  treePorts,
  treeUsesWord,
  escapeTreeText,
  validTreeRows,
  unwireTreeCell,
  type TreeLimit,
  type TreeRow,
  type TreeRowPosition,
} from '@shared/tools/bitsmixer/projection/tree-rows';

export type TreeEdit =
  | { action: 'addTreeRow'; parent: string; after?: string; inputName?: string }
  | { action: 'duplicateTreeRow' | 'removeTreeRow'; row: string }
  | { action: 'moveTreeRow'; row: string; parent: string; index: number }
  | { action: 'wireTreeCell' | 'unwireTreeCell'; row: string; cell: 'name' | 'value' }
  | { action: 'setTreeKind'; row: string; kind: TreeRow['kind'] }
  | {
      action: 'setTreeName' | 'setTreeValue' | 'setTreeRule';
      row: string;
      fields: Partial<
        Pick<
          TreeRow,
          | 'name'
          | 'value'
          | 'keyText'
          | 'valueText'
          | 'bytes'
          | 'missing'
          | 'nameMissing'
          | 'perItem'
        >
      >;
    }
  | { action: 'layOutTree'; rows: TreeRow[] };

/** A notice belongs to the applied edit, and expires when the next edit replaces its rows. */
export const treeRemovedWires = new WeakMap<readonly TreeRow[], number>();

export function treeAddProblem(
  target: TreeRowPosition,
  rowCount: number,
  slotCount?: number
): TreeLimit | 'templateChild' | 'wiredContainer' | undefined {
  if (target.row.wiredValue) return 'wiredContainer';
  if (target.depth >= TREE_DEPTH_MAX) return 'depth';
  if (target.row.perItem) return 'templateChild';
  if (rowCount >= TREE_ROWS_MAX) return 'rows';
  if (slotCount !== undefined && slotCount >= TREE_SLOTS_MAX) return 'slots';
}

function freeName(used: ReadonlySet<string | undefined>, name: string, separator = ''): string {
  if (!used.has(name)) return name;
  let suffix = 2;
  while (used.has(`${name}${separator}${suffix}`)) suffix++;
  return `${name}${separator}${suffix}`;
}

function typedNames(siblings: readonly TreeRow[]) {
  return new Set(siblings.filter(row => !row.wiredName).map(row => row.name));
}

function objectNames(siblings: readonly TreeRow[]) {
  const reserved = typedNames(siblings);
  const seen = new Set<string>();
  return new Map(
    siblings
      .filter(row => !row.wiredName)
      .map(row => {
        const name = row.name && !seen.has(row.name) ? row.name : freeName(reserved, 'item');
        seen.add(name);
        reserved.add(name);
        return [row.id, name];
      })
  );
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

function treeTextNeedsKey(row: TreeRow): boolean {
  return (
    treeUsesWord(row.wiredName ? row.keyText : row.name, 'key') ||
    treeUsesWord(row.valueText, 'key') ||
    (row.kind === 'text' && treeUsesWord(String(row.value ?? ''), 'key'))
  );
}

export function treeMoveLosesKey(row: TreeRow, parent: TreeRow): boolean {
  return parent.kind === 'array' && (row.wiredName === true || !!row.name || treeTextNeedsKey(row));
}

export function treeEditProblem(rows: TreeRow[], edit: TreeEdit) {
  if (edit.action === 'setTreeKind' && edit.kind === 'array') {
    const child = treeOutline(rows).find(
      ({ row }) => row.parent === edit.row && treeTextNeedsKey(row)
    );
    if (child) return { key: 'kindLosesKey', values: { row: child.location } } as const;
  }
  if (edit.action === 'moveTreeRow') {
    const row = rows.find(row => row.id === edit.row);
    const parent = rows.find(row => row.id === edit.parent);
    if (parent?.wiredValue) return { key: 'limits.wiredContainer' } as const;
    if (row && parent && parent.id !== row.parent && treeMoveLosesKey(row, parent))
      return { key: 'moveLosesKey' } as const;
  }
  if (edit.action === 'duplicateTreeRow') {
    const children = treeChildren(rows);
    const outline = treeOutline(rows);
    const branch = new Set(descendants(edit.row, children).map(row => row.id));
    branch.add(edit.row);
    const ports = treePorts(rows);
    if (ports.length + ports.filter(port => branch.has(port.row)).length > TREE_SLOTS_MAX)
      return { key: 'limits.slots' } as const;
    if (rows.length + branch.size > TREE_ROWS_MAX) return { key: 'limits.rows' } as const;
    if (outline.find(({ row }) => row.id === edit.row)?.parent?.perItem)
      return { key: 'limits.templateChild' } as const;
  }
}

/** Apply an outline edit as a unit, so refused moves and edits never remove a wire. */
export function editTreeRows(
  rows: TreeRow[],
  edit: TreeEdit
): { rows: TreeRow[]; selected?: string; copies?: ReadonlyMap<string, string> } | undefined {
  if (edit.action === 'layOutTree')
    return validTreeRows(edit.rows) ? { rows: edit.rows } : undefined;
  if (treeEditProblem(rows, edit)) return;

  const byId = new Map(rows.map(row => [row.id, row]));
  const children = treeChildren(rows);
  let next: TreeRow[];
  let selected: string | undefined;
  let copiesById: ReadonlyMap<string, string> | undefined;
  const replace = (row: TreeRow) => rows.map(old => (old.id === row.id ? row : old));

  if (edit.action === 'addTreeRow') {
    const target = treeOutline(rows).find(({ row }) => row.id === edit.parent);
    const input = edit.inputName !== undefined;
    if (
      !target ||
      !treeContainer(target.row.kind) ||
      treeAddProblem(target, rows.length, input ? treePorts(rows).length : undefined)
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
      ...(input ? { wiredValue: true } : {}),
      ...(parent.kind === 'object'
        ? {
            name: freeName(
              typedNames(siblings),
              escapeTreeText(edit.inputName || 'field'),
              input ? ' ' : ''
            ),
          }
        : {}),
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
      case 'wireTreeCell':
      case 'unwireTreeCell': {
        const parent = row.parent && byId.get(row.parent);
        if (!parent || (edit.cell === 'name' && parent.kind !== 'object')) return;
        const wiring = edit.action === 'wireTreeCell';
        if (wiring && edit.cell === 'value' && children.has(row.id)) return;
        const field = edit.cell === 'name' ? 'wiredName' : 'wiredValue';
        if (!wiring && !row[field]) return;
        next = replace(wiring ? { ...row, [field]: true } : unwireTreeCell(row, edit.cell));
        selected = row.id;
        break;
      }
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
          ...(r.bytesPending ? { bytesPending: { ...r.bytesPending, token: nanoid() } } : {}),
          parent: r.parent === null ? null : (ids.get(r.parent) ?? r.parent),
        }));
        const siblings = children.get(row.parent) ?? [];
        if (byId.get(row.parent)?.kind === 'object') {
          if (row.wiredName) {
            const key = row.keyText ?? '${key}';
            const used = new Set(
              siblings.map(sibling =>
                sibling.wiredName ? (sibling.keyText ?? '${key}') : sibling.name
              )
            );
            copies[0].keyText = freeName(used, key, ' ');
          } else {
            copies[0].name = freeName(typedNames(siblings), row.name || 'item');
          }
        }
        copiesById = ids;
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
        if (parent.kind === 'array') moved.name = undefined;
        if (parent.kind === 'object' && !moved.wiredName && row.parent !== parent.id) {
          const used = typedNames(others);
          if (!moved.name || used.has(moved.name)) moved.name = freeName(used, 'item');
        }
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
        if (edit.kind === 'object') {
          const names = objectNames(children.get(row.id) ?? []);
          next = next.map(child => {
            const name = names.get(child.id);
            return name === undefined || name === child.name ? child : { ...child, name };
          });
        }
        if (edit.kind === 'array') {
          next = next.map(child =>
            child.parent === row.id
              ? { ...child, name: undefined, wiredName: undefined, keyText: undefined }
              : child
          );
        }
        break;
      }
      default: {
        if (
          !(row.bytesPending && 'bytes' in edit.fields) &&
          Object.entries(edit.fields).every(([key, value]) => row[key as keyof TreeRow] === value)
        )
          return;
        next = replace({
          ...row,
          ...edit.fields,
          ...('bytes' in edit.fields ? { bytesPending: undefined } : {}),
        });
      }
    }
  }
  if (!validTreeRows(next)) return;
  return { rows: next, selected, ...(copiesById ? { copies: copiesById } : {}) };
}
