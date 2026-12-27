import { normalizedName } from '../../../format/common/jsonpath';
import { textSlots } from './text-slots';

export const TREE_VERSION = 1;
export const TREE_ROWS_OP = 'record.tree.build';
export const TREE_ROWS_MAX = 256;
export const TREE_DEPTH_MAX = 64;
export const TREE_SLOTS_MAX = 256;
export const TREE_ROOT = 'root';

export const TREE_KINDS = ['object', 'array', 'text', 'number', 'bool', 'null'] as const;
export const TREE_BYTES = ['base64', 'hex', 'text'] as const;
export const TREE_MISSING = ['fail', 'null', 'omit'] as const;
export const TREE_NAME_MISSING = ['fail', 'omit'] as const;

export interface TreeRow {
  id: string;
  parent: string | null;
  kind: (typeof TREE_KINDS)[number];
  name?: string;
  wiredName?: boolean;
  wiredValue?: boolean;
  keyText?: string;
  valueText?: string;
  value?: string | boolean;
  bytes?: (typeof TREE_BYTES)[number];
  bytesPending?: { role: 'name' | 'value'; token: string };
  missing?: (typeof TREE_MISSING)[number];
  nameMissing?: (typeof TREE_NAME_MISSING)[number];
  perItem?: boolean;
}

/** The rows with a cell that takes a wire; null where the outline has no such cell */
export function wiredTreeCell(
  rows: readonly TreeRow[],
  id: string,
  role: 'name' | 'value'
): TreeRow[] | null {
  const row = rows.find(r => r.id === id);
  const parent = row?.parent && rows.find(r => r.id === row.parent);
  if (!row || !parent || (role === 'name' && parent.kind !== 'object')) return null;
  if (role === 'value' && rows.some(r => r.parent === id)) return null;
  const wired = { ...row, [role === 'name' ? 'wiredName' : 'wiredValue']: true };
  return rows.map(r => (r === row ? wired : r));
}

export function unwireTreeCell(row: TreeRow, role: 'name' | 'value'): TreeRow {
  return {
    ...row,
    ...(role === 'name'
      ? { wiredName: undefined, keyText: undefined }
      : { wiredValue: undefined, valueText: undefined }),
    ...(row.bytesPending?.role === role ? { bytesPending: undefined } : {}),
  };
}

export function treeNameMissing(row: TreeRow): (typeof TREE_NAME_MISSING)[number] {
  return row.nameMissing ?? 'fail';
}

export function treeContainer(kind: TreeRow['kind']): boolean {
  return kind === 'object' || kind === 'array';
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]*(?![\s\S])/;
export const JSON_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?(?![\s\S])/;

/** The Tree's cells read their texts as the engine does (text-slots.ts) */
export const treeTextSlots = textSlots;

export function treeUsesWord(text: string | undefined, word: 'key' | 'value'): boolean {
  const parsed = treeTextSlots(text ?? '');
  return 'names' in parsed && parsed.names.includes(word);
}

export function treeKeyUsesValue(row: TreeRow): boolean {
  return treeUsesWord(row.wiredName ? row.keyText : row.name, 'value');
}

export function treeShowsRules({ row, parent }: TreeRowPosition): boolean {
  return !!(
    row.wiredName ||
    row.wiredValue ||
    (parent?.kind === 'object' && treeKeyUsesValue(row))
  );
}

export function escapeTreeText(text: string): string {
  return text.replace(/\$\{/g, () => '$' + '$' + '{');
}

export function treeCellProblem(
  text: string,
  cell: 'name' | 'value',
  hasKey: boolean,
  wiredKey: boolean,
  wiredValue: boolean
) {
  const parsed = treeTextSlots(text);
  if ('error' in parsed)
    return {
      key: parsed.error === 'slotUnclosed' ? 'slotUnclosed' : 'treeSlotWord',
      position: parsed.position,
    };
  for (const word of parsed.names) {
    if (word !== 'key' && word !== 'value') return { key: 'treeSlotWord' };
    if (word === 'value' && !wiredValue) return { key: 'treeSlotUnwired' };
    if (word === 'key' && (!hasKey || (cell === 'name' && !wiredKey)))
      return { key: 'treeSlotKey' };
  }
}

export function treeChildren(rows: readonly TreeRow[]) {
  const children = new Map<string, TreeRow[]>();
  for (const row of rows) {
    if (row.parent === null) continue;
    const siblings = children.get(row.parent);
    if (siblings) siblings.push(row);
    else children.set(row.parent, [row]);
  }
  return children;
}

export interface TreeRowPosition {
  row: TreeRow;
  parent: TreeRow | undefined;
  index: number;
  depth: number;
  path: string;
  location: string;
  childCount: number;
  paired: boolean;
}

function memberStep(name: string): string {
  return identifier.test(name) ? '.' + name : normalizedName(name);
}

export function treeOutline(rows: readonly TreeRow[]): TreeRowPosition[] {
  const children = treeChildren(rows);
  const outline: TreeRowPosition[] = [];
  const visit = (
    row: TreeRow,
    parent: TreeRow | undefined,
    index: number,
    depth: number,
    path: string,
    location: string,
    paired: boolean
  ) => {
    const kids = children.get(row.id) ?? [];
    outline.push({ row, parent, index, depth, path, location, paired, childCount: kids.length });
    kids.forEach((child, i) => {
      const key = child.name ?? '';
      const parsed = treeTextSlots(key);
      const knownKey = !child.wiredName && 'names' in parsed && !parsed.names.length;
      const step = row.perItem
        ? '[*]'
        : row.kind === 'array'
          ? '[' + i + ']'
          : knownKey
            ? memberStep(key.replace(/\$\$\{/g, () => '$' + '{'))
            : '';
      const childPath = path && step ? path + step : '';
      const container =
        path === '$'
          ? 'the root'
          : path
            ? '`' + path.slice(path.startsWith('$.') ? 2 : 1) + '`'
            : location;
      visit(
        child,
        row,
        i,
        depth + 1,
        childPath,
        childPath || 'row ' + (i + 1) + ' of ' + container,
        paired || !!row.perItem
      );
    });
  };
  if (rows.length) visit(rows[0], undefined, 0, 1, '$', 'the root', false);
  return outline;
}

export interface TreePort {
  id: string;
  row: string;
  role: 'name' | 'value';
}

export function treeRowPorts(row: TreeRow, parent: TreeRow | undefined): TreePort[] {
  const ports: TreePort[] = [];
  if (parent?.kind === 'object' && row.wiredName)
    ports.push({ id: row.id + ':name', row: row.id, role: 'name' });
  if (parent && row.wiredValue) ports.push({ id: row.id + ':value', row: row.id, role: 'value' });
  return ports;
}

export function treePorts(rows: readonly TreeRow[]): TreePort[] {
  return treeOutline(rows).flatMap(({ row, parent }) => treeRowPorts(row, parent));
}

/** Canvas sockets include free cells. Only wired cells occupy engine slots. */
export function treeSockets(outline: readonly TreeRowPosition[]) {
  return outline.flatMap(({ row, parent, paired, childCount }) => {
    const sockets: (TreePort & { paired: boolean })[] = [];
    if (parent?.kind === 'object')
      sockets.push({ id: row.id + ':name', row: row.id, role: 'name', paired });
    if (parent && childCount === 0)
      sockets.push({ id: row.id + ':value', row: row.id, role: 'value', paired });
    return sockets;
  });
}

export type TreeLimit = 'rows' | 'depth' | 'slots';

export function treeLimit(outline: readonly TreeRowPosition[]): TreeLimit | undefined {
  if (outline.length > TREE_ROWS_MAX) return 'rows';
  if (outline.some(r => r.depth > TREE_DEPTH_MAX)) return 'depth';
  if (
    outline.reduce((sum, { row, parent }) => sum + treeRowPorts(row, parent).length, 0) >
    TREE_SLOTS_MAX
  )
    return 'slots';
}

/** Report the first broken outline rule before projecting rows into a graph. */
export function treeRowsProblem(rows: readonly TreeRow[]) {
  if (!rows.length) return 'root';
  if (rows.length > TREE_ROWS_MAX) return 'rows';
  const [root] = rows;
  if (root.id !== TREE_ROOT || root.parent !== null || !treeContainer(root.kind)) return 'root';
  const byId = new Map(rows.map(row => [row.id, row]));
  if (byId.size !== rows.length) return 'duplicate';
  const children = treeChildren(rows);
  for (const row of rows) {
    if (row !== root) {
      const parent = row.parent === null ? undefined : byId.get(row.parent);
      if (!parent || !treeContainer(parent.kind)) return 'parent';
      if (row.wiredName && parent.kind !== 'object') return 'wiredKey';
      if (
        parent.kind === 'array' &&
        treeUsesWord(
          row.wiredValue
            ? row.valueText
            : row.kind === 'text'
              ? String(row.value ?? '')
              : undefined,
          'key'
        )
      )
        return 'arrayKeyText';
    }
    if (row.perItem && (row.kind !== 'array' || children.get(row.id)?.length !== 1))
      return 'template';
    if (row === root && (row.wiredName || row.wiredValue)) return 'rootWire';
    if (row.wiredValue && children.has(row.id)) return 'wiredContainer';
    if (row.kind === 'text' && typeof row.value !== 'string') return 'text';
    if (row.kind === 'number' && (typeof row.value !== 'string' || !JSON_NUMBER.test(row.value)))
      return 'number';
    if (row.kind === 'bool' && typeof row.value !== 'boolean') return 'bool';
  }
  // With unique ids and one parent per row, any cycle is disconnected from the root.
  const outline = treeOutline(rows);
  return outline.length !== rows.length ? 'parent' : treeLimit(outline);
}

export function validTreeRows(rows: readonly TreeRow[]): boolean {
  return treeRowsProblem(rows) === undefined;
}
