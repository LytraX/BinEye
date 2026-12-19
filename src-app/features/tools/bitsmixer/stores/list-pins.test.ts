/**
 * Pins on a list's rows (the item at the pin's index, typed as the list's items,
 * through a hidden Item at; an index past the end is "not in this data"; the path edited), the
 * list's summary (its count, never bytes) for each item type and an empty list, and the line a
 * Hex or Text view shows for a number or a bool.
 */
import { i18n } from '@i18n';
import { useSheetStore } from './sheet-store';
import { useEngineStore } from './engine-store';
import { useSourceStore } from './source-store';
import { flowOf, outputTypeOf, wiredSource } from '@shared/tools/bitsmixer/edit/wires';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { listIndexOf } from '@shared/tools/bitsmixer/projection/list-index';
import { listIndexPath, pinPreview, pinStatus } from '@/bitsmixer/features/tree/pin-model';
import { itemsWord } from '@/bitsmixer/features/lists/list-strip';
import { scalarLine } from '@/bitsmixer/features/nodes/scalar-value';

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

const sheet = () => useSheetStore.getState();
const t = i18n.t.bind(i18n) as never;

function add(node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) {
  return sheet().addNode(node, { x: 0, y: 0 });
}

/** JSON → Query $[*] Values as numbers → a Tree view: a list of numbers in the view */
function numbersInTree() {
  const input = add({ kind: 'input' });
  const parse = add({ kind: 'op', op: 'parse.json.parse' });
  const query = add({ kind: 'op', op: 'record.path.query' });
  const tree = add({ kind: 'monitor.tree' });
  sheet().connect({ node: input, port: 'out' }, { node: parse, port: 'in' });
  sheet().connect({ node: parse, port: 'out' }, { node: query, port: 'in' });
  sheet().setParam(query, 'itemType', 'number');
  expect(sheet().connect({ node: query, port: 'values' }, { node: tree, port: 'in' })).toBe(true);
  return { input, query, tree };
}

/** A float number value */
function float(v: number): Uint8Array {
  const b = new Uint8Array(12);
  b.set([1, 1, 64, 0]);
  new DataView(b.buffer).setFloat64(4, v, true);
  return b;
}

describe('pins on a list’s rows', () => {
  it('reads an index path, a negative one too, and nothing else', () => {
    expect(listIndexOf('[8]')).toBe(8);
    expect(listIndexOf(' [ -1 ] ')).toBe(-1);
    expect(listIndexOf(listIndexPath(12))).toBe(12);
    for (const bad of ['8', '$[8]', '[8', '[a]', '[1.5]', '[]', '$.price']) {
      expect(listIndexOf(bad)).toBeNull();
    }
  });

  it('gives the item, typed as the list’s items, through a hidden Item at', () => {
    const { tree } = numbersInTree();
    const pin = sheet().addPin(tree, { name: 'item 8', path: '[8]', type: 'number' });
    expect(outputTypeOf(sheet(), { node: tree, port: pin })).toBe('number');
    const g = projectGraph(sheet(), () => ({ hex: '5b315d' }));
    const hidden = g.nodes[`${tree}~pin~${pin}`];
    expect(hidden).toMatchObject({ op: 'list.shape.item-at', params: { index: 8 } });
    expect(g.wires).toContainEqual({
      from: expect.stringMatching(/\.values$/),
      to: `${tree}~pin~${pin}.in`,
    });
    // Its value reads as a number: 6.95, not its bytes
    expect(
      pinPreview('number', { head: float(6.95), size: 12, known: 12, state: 'done' } as never)
    ).toBe('6.95');
  });

  it('follows the list’s item type, and a wire from it is read as that', () => {
    const { tree, query } = numbersInTree();
    const pin = sheet().addPin(tree, { name: 'item 0', path: '[0]', type: 'number' });
    sheet().setParam(query, 'itemType', 'text');
    expect(flowOf(sheet(), tree).outputs[pin]).toBe('text');
    const dec = add({ kind: 'op', op: 'encode.url.decode' });
    expect(sheet().connect({ node: tree, port: pin }, { node: dec, port: 'in' })).toBe(true);
    expect(wiredSource(sheet(), { node: dec, port: 'in' })).toMatchObject({
      resultId: `${tree}~pin~${pin}`,
      port: 'out',
      first: true,
      type: 'text',
    });
  });

  it('takes an edited path, and has no hidden op while the path isn’t an index', () => {
    const { tree } = numbersInTree();
    const pin = sheet().addPin(tree, { name: 'item 8', path: '[8]', type: 'number' });
    sheet().updatePin(tree, pin, { path: '[2]' });
    let g = projectGraph(sheet(), () => ({ hex: '5b315d' }));
    expect(g.nodes[`${tree}~pin~${pin}`]).toMatchObject({ params: { index: 2 } });
    sheet().updatePin(tree, pin, { path: '$.x' });
    g = projectGraph(sheet(), () => ({ hex: '5b315d' }));
    expect(g.nodes[`${tree}~pin~${pin}`]).toBeUndefined();
  });

  it('says an index past the list’s end as a record pin’s "not in this data"', () => {
    const error = {
      key: 'list.shape.item-at.errors.outOfRange',
      values: { index: '20', count: '12' },
      node: 'n4~pin~p1',
    };
    expect(
      pinStatus(
        { head: new Uint8Array(0), size: null, known: 0, state: 'error', error } as never,
        true,
        'n4~pin~p1'
      ).state
    ).toBe('notFound');
  });
});

describe('a list’s summary: its count, never its bytes', () => {
  it('says the count for each item type, and an empty list', () => {
    const summary = (item: string, n: number) =>
      i18n.t('tools.bitsmixer.list.summary', { items: itemsWord(t, item, n) });
    expect(summary('number', 12)).toBe('list · 12 numbers');
    expect(summary('number', 1)).toBe('list · 1 number');
    expect(summary('text', 4)).toBe('list · 4 texts');
    expect(summary('bool', 3)).toBe('list · 3 bools');
    expect(summary('bytes', 4)).toBe('list · 4 items (bytes)');
    expect(summary('bytes', 1)).toBe('list · 1 item (bytes)');
    expect(summary('text', 0)).toBe('list · 0 texts');
    expect(summary('number', 1234567)).toBe('list · 1,234,567 numbers');
  });

  it('wires from Query’s Values read its own output, not Query’s record', () => {
    const { query } = numbersInTree();
    const count = add({ kind: 'op', op: 'list.shape.count' });
    sheet().connect({ node: query, port: 'values' }, { node: count, port: 'in' });
    expect(wiredSource(sheet(), { node: count, port: 'in' })).toMatchObject({
      resultId: query,
      port: 'values',
      first: false,
      type: 'list<number>',
    });
  });
});

describe('a number or a bool in a Hex or Text view: one line', () => {
  it('says the value and its kind', () => {
    expect(scalarLine(t, 'number', new Uint8Array([0, 2, 8, 0, 12]))).toBe('Number: 12, uint8');
    expect(scalarLine(t, 'number', new Uint8Array([0, 0, 8, 0, 12]))).toBe('12');
    expect(scalarLine(t, 'number', float(19.99))).toBe('Number: 19.99, binary64');
    expect(scalarLine(t, 'bool', new Uint8Array([1]))).toBe('Bool: true');
    expect(scalarLine(t, 'number', new Uint8Array([2, 0, 64, 0]))).toBe(
      'Number: a number kind this BinEye doesn’t know'
    );
  });
});
