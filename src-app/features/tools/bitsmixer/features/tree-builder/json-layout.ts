import { nanoid } from 'nanoid';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { bytesToHex } from '@shared/tools/bitsmixer/projection/inline-data';
import { probePrefix } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  TREE_DEPTH_MAX,
  TREE_ROOT,
  TREE_ROWS_MAX,
  escapeTreeText,
  type TreeRow,
} from '@shared/tools/bitsmixer/projection/tree-rows';
import {
  decodeItem,
  decodeTrailer,
  ITEM_SIZE,
  keyTextOf,
  sourceText,
  textOf,
  TRAILER_SIZE,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { errorText, specOf } from '@/bitsmixer/engine/ops';
import { runtime } from '@/bitsmixer/engine/runtime';
import i18n from 'i18next';

const JSON_PARSE = 'parse.json.parse';
const words = (key: 'rows' | 'depth' | 'root' | 'record') => {
  if (key === 'rows') return i18n.t('tools.bitsmixer.nodes.treeBuilder.limits.rows');
  if (key === 'depth') return i18n.t('tools.bitsmixer.nodes.treeBuilder.limits.depth');
  if (key === 'root') return i18n.t('tools.bitsmixer.nodes.treeBuilder.paste.root');
  return i18n.t('tools.bitsmixer.nodes.treeBuilder.paste.record');
};

/** Read the parser's indexed values and their source ranges, including every number digit. */
export function rowsFromJsonRecord(trailer: RecordTrailer, items: Uint8Array, source: Uint8Array) {
  if (trailer.itemCount > TREE_ROWS_MAX) throw new Error(words('rows'));
  if (trailer.itemsOffset !== source.length || items.length !== trailer.itemCount * ITEM_SIZE)
    throw new Error(words('record'));
  const rows: TreeRow[] = [];
  const at = (index: number) => decodeItem(items, index * ITEM_SIZE, trailer.format, trailer.flags);
  const visit = (index: number, parent: string | null, depth: number, name?: string) => {
    if (depth > TREE_DEPTH_MAX) throw new Error(words('depth'));
    const item = at(index);
    if (parent === null && item.kind !== 'object' && item.kind !== 'array')
      throw new Error(words('root'));
    const id = parent === null ? TREE_ROOT : nanoid();
    const row: TreeRow = {
      id,
      parent,
      kind: 'null',
      ...(name === undefined ? {} : { name: escapeTreeText(name) }),
    };
    rows.push(row);
    switch (item.kind) {
      case 'array':
      case 'object': {
        row.kind = item.kind;
        const names = new Set<string>();
        for (let k = 0; k < item.count; k++) {
          const childIndex = item.first + k;
          let childName: string | undefined;
          if (item.kind === 'object') {
            const child = at(childIndex);
            childName = keyTextOf(
              child,
              source.subarray(child.keyOffset, child.keyOffset + child.keyLength)
            );
            if (names.has(childName))
              throw new Error(
                i18n.t('tools.bitsmixer.nodes.treeBuilder.paste.duplicate', {
                  name: JSON.stringify(childName),
                })
              );
            names.add(childName);
          }
          visit(childIndex, id, depth + 1, childName);
        }
        break;
      }
      case 'string':
        row.kind = 'text';
        row.value = escapeTreeText(
          textOf(item, source.subarray(item.offset, item.offset + item.length))
        );
        break;
      case 'number':
        row.kind = 'number';
        row.value = sourceText(item, source.subarray(item.offset, item.offset + item.length));
        break;
      case 'true':
      case 'false':
        row.kind = 'bool';
        row.value = item.kind === 'true';
        break;
      case 'null':
        break;
      default:
        throw new Error(words('record'));
    }
  };
  visit(trailer.root, null, 1);
  return rows;
}

/** Parse beside the sheet in the engine, removing the probe on success, failure or dismissal. */
export async function layOutJson(text: string, signal: AbortSignal): Promise<TreeRow[]> {
  const name = `tree-json-${nanoid()}`;
  const prefix = probePrefix(name);
  const input = `${prefix}input`;
  const parse = `${prefix}parse`;
  const source = new TextEncoder().encode(text);
  const spec = specOf(JSON_PARSE);
  signal.throwIfAborted();
  runtime.setProbe(name, {
    nodes: {
      [input]: { type: 'input', value: { hex: bytesToHex(source) } },
      [parse]: {
        type: 'op',
        op: JSON_PARSE,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { maxDepth: TREE_DEPTH_MAX, maxItems: TREE_ROWS_MAX },
      },
    },
    wires: [{ from: `${input}.out`, to: `${parse}.in` }],
  });
  try {
    await runtime.whenSent([parse], undefined, signal);
    const client = await runtime.engineClient();
    const read = (offset: number, length: number) =>
      client.request(parse, 'out', offset, length, { priority: 4, signal }).result;
    const { size } = await read(0, 1);
    if (size === null || size < TRAILER_SIZE) throw new Error(words('record'));
    const trailer = decodeTrailer((await read(size - TRAILER_SIZE, TRAILER_SIZE)).bytes);
    if (!trailer) throw new Error(words('record'));
    if (trailer.itemCount > TREE_ROWS_MAX) throw new Error(words('rows'));
    const { bytes } = await read(trailer.itemsOffset, trailer.itemCount * ITEM_SIZE);
    return rowsFromJsonRecord(trailer, bytes, source);
  } catch (error) {
    if (error instanceof BmError && error.key) {
      if (error.key === `${JSON_PARSE}.errors.limitDepth`) throw new Error(words('depth'));
      if (error.key === `${JSON_PARSE}.errors.limitItems`) throw new Error(words('rows'));
      throw new Error(errorText({ key: error.key, values: error.values ?? {} }, JSON_PARSE));
    }
    throw error;
  } finally {
    runtime.setProbe(name, null);
  }
}
