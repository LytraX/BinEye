/**
 * Lists on the sheet: the types the wires carry (a list where a node runs per item),
 * the wires a list may make, the refusals with the design's words, Query's Values' type from its
 * item type, a list pin's hidden op, and Text to number put between text and a number port.
 */
import { useSheetStore } from './sheet-store';
import { useEngineStore } from './engine-store';
import { useSourceStore } from './source-store';
import { canConnect, dropRefusal } from './ports';
import {
  converterOf,
  flowOf,
  inputTakes,
  liftedPorts,
  outputTypeOf,
  portOf,
} from '@shared/tools/bitsmixer/edit/wires';
import { takeTier } from '@/bitsmixer/features/sheets/bitsmixer-sheet/drop-add';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { howTaken, typing } from '@shared/tools/bitsmixer/list-types';
import { specOf } from '@shared/tools/bitsmixer/ops';

beforeEach(() => {
  useSheetStore.getState().reset();
  useEngineStore.getState().reset();
  useSourceStore.getState().reset();
});

function add(node: Parameters<ReturnType<typeof useSheetStore.getState>['addNode']>[0]) {
  return useSheetStore.getState().addNode(node, { x: 0, y: 0 });
}

const out = (node: string, port = 'out') => ({ node, port });
const sheet = () => useSheetStore.getState();
const typedOutputs = (op: string) =>
  Object.fromEntries(specOf(op)?.outputs.map(({ id, type }) => [id, type]) ?? []);

describe('the typing rule (the engine’s Graph::computeTyping)', () => {
  it('takes a list of what a single-value port takes per item, and a list port whole', () => {
    expect(howTaken({ type: 'bytes' }, 'list<text>')).toBe('each');
    expect(howTaken({ type: 'text' }, 'list<bytes>')).toBeNull();
    expect(howTaken({ type: 'list', items: ['bytes', 'text'] }, 'list<text>')).toBe('whole');
    expect(howTaken({ type: 'list', items: ['bytes', 'text'] }, 'list<number>')).toBeNull();
    expect(howTaken({ type: 'list', items: ['bytes', 'text'] }, 'text')).toBeNull();
    expect(howTaken({ type: 'record', accepts: ['list'] }, 'list<number>')).toBe('whole');
    expect(howTaken({ type: 'record', accepts: ['list'] }, 'record')).toBe('single');
  });

  it('gives a list on each output per item, and refuses a list or a record per item', () => {
    const b64 = specOf('encode.base64.decode');
    const split = specOf('list.split.split');
    const json = specOf('parse.json.parse');
    if (!b64 || !split || !json) throw new Error('specs');
    expect(typing(b64, { in: 'list<text>' }, {})).toMatchObject({
      ok: true,
      lifted: true,
      liftedPorts: ['in'],
      outputs: { out: 'list<bytes>' },
    });
    expect(typing(split, { in: 'text' }, {})).toMatchObject({
      ok: true,
      outputs: { out: 'list<text>' },
    });
    expect(typing(split, { in: 'list<text>' }, {})).toEqual({ ok: false, error: 'listOfLists' });
    expect(typing(json, { in: 'list<text>' }, {})).toEqual({ ok: false, error: 'listOfRecords' });
  });

  it('runs an op per item when any output can be in a list, and leaves the others out', () => {
    const qr = specOf('image.qr.read');
    const set = specOf('record.path.set');
    if (!qr || !set) throw new Error('specs');
    const each = typing(qr, { in: 'list<image>' }, {});
    expect(each).toMatchObject({ ok: true, lifted: true, outputs: { text: 'list<text>' } });
    expect(each).toMatchObject({ leftOut: { all: 'listOfLists', details: 'listOfRecords' } });
    expect(typing(qr, { in: 'image' }, {})).not.toHaveProperty('leftOut');
    // Each pass gives the next one its record
    const paths = { in: 'record', path: 'list<text>' };
    expect(typing(set, paths, {})).toMatchObject({ leftOut: { out: 'listOfRecords' } });
    expect(typing(set, paths, {}, false, true)).toEqual({ ok: false, error: 'listOfRecords' });
  });

  it('takes a list of images only where the port names them', () => {
    const images = 'list<image>';
    const taken = ['item-at', 'first', 'last', 'slice', 'reverse', 'count'].map(
      name => `list.shape.${name}`
    );
    for (const id of [...taken, 'list.choose.filter', 'list.choose.unique'])
      expect(howTaken(specOf(id)?.inputs[0] ?? { type: '' }, images)).toBe('whole');
    for (const id of ['list.choose.sort', 'list.join.join', 'format.json.format'])
      expect(howTaken(specOf(id)?.inputs[0] ?? { type: '' }, images)).toBeNull();
    expect(howTaken({ type: 'image' }, images)).toBe('each');
    expect(howTaken({ type: 'bytes' }, images)).toBeNull();
  });

  it('follows an input (Join, Item at) and a parameter (Query’s Values)', () => {
    const join = specOf('list.join.join');
    const itemAt = specOf('list.shape.item-at');
    const query = specOf('record.path.query');
    if (!join || !itemAt || !query) throw new Error('specs');
    expect(typing(join, { in: 'list<text>' }, {})).toMatchObject({ outputs: { out: 'text' } });
    expect(typing(itemAt, { in: 'list<number>' }, {})).toMatchObject({
      outputs: { out: 'number' },
    });
    expect(typing(query, { in: 'record' }, { itemType: 'number' })).toMatchObject({
      outputs: { out: 'record', count: 'number', values: 'list<number>' },
    });
  });
});

describe('a parameter’s port that accepts a list (the engine’s paramPortLists, the same cases)', () => {
  it('takes a list whole where its port accepts one, and runs per item where it doesn’t', () => {
    const pem = specOf('encode.pem.encode');
    const xor = specOf('bits.logic.xor');
    if (!pem || !xor) throw new Error('specs');
    // A single value into Label: not lifted
    expect(typing(pem, { in: 'bytes', label: 'text' }, {})).toMatchObject({
      ok: true,
      lifted: false,
      outputs: { out: 'text' },
    });
    // Lists into Bytes and Label: both whole, one text
    expect(typing(pem, { in: 'list<bytes>', label: 'list<text>' }, {})).toMatchObject({
      ok: true,
      lifted: false,
      liftedPorts: [],
      outputs: { out: 'text' },
    });
    const labelPort = {
      type: 'text',
      accepts: pem.params.find(p => p.id === 'label')?.port?.accepts,
    };
    expect(howTaken(labelPort, 'list<text>')).toBe('whole');
    expect(howTaken(labelPort, 'text')).toBe('single');
    // Another item type is still taken whole: the op refuses it with the item's place
    expect(typing(pem, { in: 'list<bytes>', label: 'list<number>' }, {})).toMatchObject({
      ok: true,
      lifted: false,
    });
    // XOR's Key has no accepts: a list runs XOR per item
    expect(typing(xor, { in: 'bytes', key: 'list<bytes>' }, {})).toMatchObject({
      ok: true,
      lifted: true,
      liftedPorts: ['key'],
      outputs: { out: 'list<bytes>' },
    });
  });
});

describe('a parameter’s port that accepts a list, on the sheet (PEM encode’s Label)', () => {
  function labelPort() {
    const pem = add({ kind: 'op', op: 'encode.pem.encode' });
    const node = sheet().nodes.find(n => n.id === pem);
    const port = node && portOf(node, 'label');
    if (!port) throw new Error('label port');
    return { pem, port };
  }
  /** A list of numbers: Query's Values with its item type set */
  function numbers() {
    const input = add({ kind: 'input' });
    const parse = add({ kind: 'op', op: 'parse.json.parse' });
    const query = add({ kind: 'op', op: 'record.path.query' });
    sheet().connect(out(input), { node: parse, port: 'in' });
    sheet().connect(out(parse), { node: query, port: 'in' });
    sheet().setParam(query, 'itemType', 'number');
    return out(query, 'values');
  }

  it('carries its spec’s accepts, so a list of another item type is taken whole', () => {
    const { pem, port } = labelPort();
    expect(port).toMatchObject({ type: 'text', param: true, accepts: ['list'] });
    expect(inputTakes(port, 'list<number>')).toBe(true);
    const values = numbers();
    expect(outputTypeOf(sheet(), values)).toBe('list<number>');
    expect(canConnect(sheet(), values, { node: pem, port: 'label' })).toBe(true);
    expect(dropRefusal(sheet(), values, { node: pem, port: 'label' })).toBeNull();
    expect(sheet().connect(values, { node: pem, port: 'label' })).toBe(true);
    expect(liftedPorts(sheet(), pem)).toEqual([]);
  });

  it('ranks a list of texts into Label as taken as it is, not per item', () => {
    const { port } = labelPort();
    expect(takeTier(port, 'list<text>')).toBe(0);
    expect(takeTier(port, 'text')).toBe(0);
    // XOR's Key has no accepts: a list runs it per item
    const xor = add({ kind: 'op', op: 'bits.logic.xor' });
    const node = sheet().nodes.find(n => n.id === xor);
    const key = node && portOf(node, 'key');
    if (!key) throw new Error('key port');
    expect(key.accepts).toBeUndefined();
    expect(takeTier(key, 'list<bytes>')).toBe(1);
  });

  it('a list of bytes into Label gets the Decode text chip, and is still taken whole', () => {
    const { pem } = labelPort();
    const input = add({ kind: 'input' });
    const decode = add({ kind: 'op', op: 'encode.pem.decode' });
    sheet().connect(out(input), { node: decode, port: 'in' });
    expect(outputTypeOf(sheet(), out(decode, 'blocks'))).toBe('list<bytes>');
    expect(sheet().connect(out(decode, 'blocks'), { node: pem, port: 'label' })).toBe(true);
    const edge = sheet().edges.find(e => e.to.node === pem && e.to.port === 'label');
    expect(edge && converterOf(sheet(), edge)?.op).toBe('text.encoding.decode');
    expect(liftedPorts(sheet(), pem)).toEqual([]);
  });
});

describe('lists on the sheet', () => {
  it('flows a list on: Split, then URL decode per item, then Join', () => {
    const input = add({ kind: 'input' });
    const split = add({ kind: 'op', op: 'list.split.split' });
    const dec = add({ kind: 'op', op: 'encode.url.decode' });
    const join = add({ kind: 'op', op: 'list.join.join' });
    expect(sheet().connect(out(input), { node: split, port: 'in' })).toBe(true);
    expect(sheet().connect(out(split), { node: dec, port: 'in' })).toBe(true);
    expect(sheet().connect(out(dec), { node: join, port: 'in' })).toBe(true);
    expect(outputTypeOf(sheet(), out(split))).toBe('list<bytes>');
    expect(outputTypeOf(sheet(), out(dec))).toBe('list<bytes>');
    expect(outputTypeOf(sheet(), out(join))).toBe('bytes');
    expect(liftedPorts(sheet(), dec)).toEqual(['in']);
    expect(liftedPorts(sheet(), join)).toEqual([]);
  });

  it('refuses Split on a list and a parser on a list, with the design’s words, also downstream', () => {
    const input = add({ kind: 'input' });
    const split = add({ kind: 'op', op: 'list.split.split' });
    const split2 = add({ kind: 'op', op: 'list.split.split' });
    const parse = add({ kind: 'op', op: 'parse.json.parse' });
    sheet().connect(out(input), { node: split, port: 'in' });
    expect(canConnect(sheet(), out(split), { node: split2, port: 'in' })).toBe(false);
    expect(dropRefusal(sheet(), out(split), { node: split2, port: 'in' })).toEqual({
      kind: 'listOfLists',
      op: 'list.split.split',
    });
    expect(dropRefusal(sheet(), out(split), { node: parse, port: 'in' })).toEqual({
      kind: 'listOfRecords',
      op: 'parse.json.parse',
    });
    // A list reaching Split through URL decode: refused at the wire that would make it
    const dec = add({ kind: 'op', op: 'encode.url.decode' });
    const split3 = add({ kind: 'op', op: 'list.split.split' });
    expect(sheet().connect(out(dec), { node: split3, port: 'in' })).toBe(true);
    expect(canConnect(sheet(), out(split), { node: dec, port: 'in' })).toBe(false);
    expect(dropRefusal(sheet(), out(split), { node: dec, port: 'in' })).toMatchObject({
      kind: 'listOfLists',
    });
  });

  it('makes no wire from an output that a run per item leaves out', () => {
    const files = add({ kind: 'input.list' });
    const text = add({ kind: 'input' });
    const find = add({ kind: 'op', op: 'extract.strings.find' });
    const tree = add({ kind: 'monitor.tree' });
    const into = { node: find, port: 'in' };
    const found = Object.keys(typedOutputs('extract.strings.find')).find(
      id => typedOutputs('extract.strings.find')[id] === 'record'
    );
    if (!found) throw new Error('a record');
    const words = { kind: 'listOfRecords', op: 'extract.strings.find' };
    expect(sheet().connect(out(files), into)).toBe(true);
    expect(dropRefusal(sheet(), out(find, found), { node: tree, port: 'in' })).toEqual(words);
    // And no list where such a wire is
    expect(sheet().connect(out(text), into)).toBe(true);
    expect(sheet().connect(out(find, found), { node: tree, port: 'in' })).toBe(true);
    expect(dropRefusal(sheet(), out(files), into)).toEqual(words);
    expect(sheet().connect(out(files), into)).toBe(false);
  });

  it('formats a record for a text port and offers Text to number on a number port', () => {
    const input = add({ kind: 'input' });
    const parse = add({ kind: 'op', op: 'parse.json.parse' });
    const url = add({ kind: 'op', op: 'encode.url.decode' });
    sheet().connect(out(input), { node: parse, port: 'in' });
    expect(sheet().connect(out(parse), { node: url, port: 'in' })).toBe(true);
    const formatted = sheet().edges.find(edge => edge.to.node === url);
    expect(formatted && converterOf(sheet(), formatted)?.op).toBe('format.json.format');
    // Query's Values as text into a number port: the drop puts Text to number between them
    const query = add({ kind: 'op', op: 'record.path.query' });
    sheet().connect(out(parse), { node: query, port: 'in' });
    expect(outputTypeOf(sheet(), out(query, 'values'))).toBe('list<text>');
    const count = add({ kind: 'op', op: 'list.shape.item-at' });
    const num = add({ kind: 'op', op: 'bridge.text.to-number' });
    expect(canConnect(sheet(), out(query, 'values'), { node: num, port: 'in' })).toBe(true);
    // A list of texts into Item at's list port: whole
    expect(canConnect(sheet(), out(query, 'values'), { node: count, port: 'in' })).toBe(true);
  });

  it('gives Query’s Values its item type, and a list pin its hidden list op', () => {
    const input = add({ kind: 'input' });
    const parse = add({ kind: 'op', op: 'parse.json.parse' });
    const query = add({ kind: 'op', op: 'record.path.query' });
    sheet().connect(out(input), { node: parse, port: 'in' });
    sheet().connect(out(parse), { node: query, port: 'in' });
    sheet().setParam(query, 'itemType', 'number');
    expect(flowOf(sheet(), query).outputs.values).toBe('list<number>');
    const tree = add({ kind: 'monitor.tree' });
    sheet().connect(out(parse), { node: tree, port: 'in' });
    sheet().addPin(tree, { name: 'ids', path: '$.ids', type: 'list<number>' });
    const pin = sheet().nodes.find(n => n.id === tree);
    if (pin?.kind !== 'monitor.tree') throw new Error('tree');
    const g = projectGraph(sheet(), () => ({ hex: '7b7d' }));
    const hidden = Object.entries(g.nodes).find(([id]) => id.includes('~pin~'));
    expect(hidden?.[1]).toMatchObject({
      op: 'record.path.list',
      params: { path: '$.ids', itemType: 'number' },
    });
  });
});
