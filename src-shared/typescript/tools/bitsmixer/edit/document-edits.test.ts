/**
 * The canvas's rules as an agent's edits meet them (document-edits.ts), each with its answer
 * written by hand. The rules' other tests are the stores': sheet-store (the types, loops, a wire
 * replaced, what a node starts with), converters, bypass, repeat, check, template, tree,
 * twin-sockets, node-name, sheets-store, lists, collapse
 */
import '@i18n';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { arrangedAmong, arrangedPlaces } from './arrange';
import * as edits from './document-edits';

const at = { x: 0, y: 0 };

function opened(insertConverters = true, more: Partial<ManifestDoc> = {}): edits.EditedDocument {
  const read = parseManifest(JSON.stringify({ ...createManifest('rules'), ...more }));
  if (!read.success) throw new Error('the test document');
  return edits.editDocument(read.manifest, insertConverters);
}

const SHEET = 'sheet-1';
const op = (doc: edits.EditedDocument, id: string) =>
  edits.addNode(doc, SHEET, { kind: 'op', op: id }, at);
const view = (doc: edits.EditedDocument) => edits.addNode(doc, SHEET, { kind: 'monitor.text' }, at);
const input = (doc: edits.EditedDocument) => edits.addNode(doc, SHEET, { kind: 'input' }, at);
const wired = (doc: edits.EditedDocument, from: string, to: string, port = 'in') =>
  edits.connect(doc, SHEET, { node: from, port: 'out' }, { node: to, port });

/** Why an edit is refused: the reason, or a wire's */
function refused(edit: () => unknown): string {
  try {
    edit();
  } catch (error) {
    if (error instanceof edits.EditRefusal) return error.wire?.kind ?? error.reason;
    throw error;
  }
  return 'made';
}

describe('a wire', () => {
  it('from bytes into a text port goes through Decode text, and is refused with converters off', () => {
    const on = opened();
    expect(wired(on, input(on), op(on, 'text.encoding.fix-mojibake'))).toBe(true);
    const off = opened(false);
    const [from, to] = [input(off), op(off, 'text.encoding.fix-mojibake')];
    expect(refused(() => wired(off, from, to))).toBe('decode');
    expect(edits.sheetOf(off, SHEET).edges).toEqual([]);
  });

  it('from text into a bytes port goes with converters off too', () => {
    const doc = opened(false);
    expect(
      refused(() => wired(doc, op(doc, 'encode.hex.encode'), op(doc, 'hash.sha2.digest')))
    ).toBe('made');
  });

  it('that closes a loop is refused', () => {
    const doc = opened();
    const [a, b] = [op(doc, 'encode.hex.encode'), op(doc, 'encode.hex.encode')];
    wired(doc, a, b);
    expect(refused(() => wired(doc, b, a))).toBe('loop');
    expect(refused(() => wired(doc, a, a))).toBe('loop');
  });

  it('takes the place of the one there', () => {
    const doc = opened();
    const [a, b, to] = [input(doc), input(doc), op(doc, 'encode.hex.encode')];
    wired(doc, a, to);
    wired(doc, b, to);
    expect(edits.sheetOf(doc, SHEET).edges.map(e => e.from.node)).toEqual([b]);
  });
});

describe('a parameter takes what its control gives', () => {
  const set = (id: string, param: string, value: unknown) => {
    const doc = opened();
    const node = op(doc, id);
    const why = refused(() => edits.setParam(doc, SHEET, node, param, value as BmParam));
    const read = edits.nodeOf(doc, SHEET, node);
    return [why, read.kind === 'op' ? read.params[param] : undefined];
  };
  it.each([
    ['hash.sha2.digest', 'variant', 'sha512', 'made', 'sha512'],
    ['hash.sha2.digest', 'variant', 'md99', 'param.option', 'sha256'],
    ['hash.sha2.digest', 'variant', 512, 'param.option', 'sha256'],
    ['encode.base64.encode', 'padding', false, 'made', false],
    ['encode.base64.encode', 'padding', 0, 'param.bool', true],
    ['list.split.split', 'separator', { hex: '0D 0a' }, 'made', { hex: '0d0a' }],
    ['list.split.split', 'separator', { hex: 'f' }, 'param.hex', { hex: '2c' }],
    ['list.split.split', 'separator', ',', 'param.hex', { hex: '2c' }],
    ['list.split.split', 'pattern', 'a\nb', 'param.line', ''],
    ['list.split.split', 'nothing', 1, 'noParam', undefined],
  ])('%s %s %j: %s', (id, param, value, why, kept) => {
    expect(set(id, param, value)).toEqual([why, kept]);
  });

  it('a number within its range alone', () => {
    expect(set('hash.shake.digest', 'length', 64)).toEqual(['made', 64]);
    expect(set('hash.shake.digest', 'length', -1)[0]).toBe('param.range');
    expect(set('hash.shake.digest', 'length', 1.5)[0]).toBe('param.range');
  });

  it('and a key of a length its op refuses, which the node shows', () => {
    expect(set('cipher.aes.encrypt', 'key', { hex: '00' })).toEqual(['made', { hex: '00' }]);
  });
});

describe('repeat and bypass', () => {
  const repeat = (id: string, mode: object) => {
    const doc = opened();
    const node = op(doc, id);
    return refused(() => edits.setRepeat(doc, SHEET, node, true, mode));
  };
  it.each([
    ['encode.base64.decode', {}, 'made'],
    ['encode.base64.decode', { until: 'same' }, 'made'],
    ['encode.base64.decode', { until: 'banana' }, 'repeat.until'],
    ['encode.base64.decode', { max: 1 }, 'made'],
    ['encode.base64.decode', { max: 0 }, 'repeat.max'],
    ['encode.base64.decode', { max: 2.5 }, 'repeat.max'],
    ['encode.base64.decode', { pass: 'last' }, 'made'],
    ['encode.base64.decode', { pass: 'first' }, 'repeat.pass'],
    ['encode.base64.decode', { text: 'yes' }, 'repeat.text'],
    // An encoder takes any input: until it fails would never end
    ['encode.base64.encode', { until: 'fails' }, 'repeat.neverFails'],
    ['encode.base64.encode', { until: 'count', max: 3 }, 'made'],
    ['parse.json.parse', {}, 'cantRepeat'],
  ])('%s repeats with %j: %s', (id, mode, why) => {
    expect(repeat(id, mode)).toBe(why);
  });

  it('bypass what passes a value of one type on, and nothing else', () => {
    const doc = opened();
    const [hash, parse, shown] = [
      op(doc, 'encode.base64.decode'),
      op(doc, 'parse.json.parse'),
      view(doc),
    ];
    expect(refused(() => edits.setBypass(doc, SHEET, hash, true))).toBe('made');
    expect(refused(() => edits.setBypass(doc, SHEET, parse, true))).toBe('cantBypass');
    expect(refused(() => edits.setBypass(doc, SHEET, shown, true))).toBe('cantBypass');
  });
});

describe('a Check', () => {
  const row = { what: { input: 'a', prop: 'size' }, test: 'empty' } as Omit<CheckRow, 'id'>;

  it('gives a rule the next id, holds 64, and a removed one’s id again only past the others', () => {
    const doc = opened();
    const check = edits.addNode(doc, SHEET, { kind: 'monitor.check' }, at);
    expect(edits.addCheckRow(doc, SHEET, check, row)).toBe('r1');
    expect(edits.addCheckRow(doc, SHEET, check, row)).toBe('r2');
    edits.removeCheckRow(doc, SHEET, check, 'r1');
    expect(edits.addCheckRow(doc, SHEET, check, row)).toBe('r3');
    for (let i = 3; i <= 64; i++) edits.addCheckRow(doc, SHEET, check, row);
    expect(refused(() => edits.addCheckRow(doc, SHEET, check, row))).toBe('checkFull');
    expect(refused(() => edits.removeCheckRow(doc, SHEET, check, 'r1'))).toBe('noRow');
    expect(refused(() => edits.addCheckRow(doc, SHEET, view(doc), row))).toBe('notCheck');
  });
});

describe('a document’s sheets and sources', () => {
  it('a sheet’s name is its own, and the last sheet stays', () => {
    const doc = opened();
    expect(edits.addSheet(doc, 'Keys')).toBe('sheet-2');
    expect(refused(() => edits.addSheet(doc, ' Keys '))).toBe('sheetTaken');
    expect(refused(() => edits.renameSheet(doc, SHEET, 'Keys'))).toBe('sheetTaken');
    expect(refused(() => edits.renameSheet(doc, SHEET, ' '))).toBe('sheetName');
    expect(refused(() => edits.renameSheet(doc, 'sheet-2', 'Keys'))).toBe('made');
    edits.removeSheet(doc, SHEET);
    expect(refused(() => edits.removeSheet(doc, 'sheet-2'))).toBe('lastSheet');
  });

  it('an Input’s source goes with the last node that reads it', () => {
    const doc = opened();
    const node = input(doc);
    expect(doc.sources.map(s => s.id)).toEqual(['src-1']);
    edits.removeNode(doc, SHEET, node);
    expect(doc.sources).toEqual([]);
  });

  it('a value set is at most 4 KiB, as the manifest keeps one', () => {
    const doc = opened();
    const node = input(doc);
    const set = (bytes: number) =>
      refused(() => edits.setInputValue(doc, SHEET, node, new Uint8Array(bytes), 'hex'));
    expect(set(4096)).toBe('made');
    expect(set(4097)).toBe('valueTooLong');
  });
});

describe('arranging a sheet', () => {
  /** An Input into Hex encode into a view, and a Number input wired to nothing */
  function flow() {
    const doc = opened();
    const ids = [input(doc), op(doc, 'encode.hex.encode'), view(doc)];
    const alone = edits.addNode(doc, SHEET, { kind: 'input.number' }, at);
    wired(doc, ids[0], ids[1]);
    wired(doc, ids[1], ids[2]);
    return { doc, ids, alone };
  }

  it('puts each node right of what feeds it, 80 px apart, and a part of its own under the rest', () => {
    const { doc, ids, alone } = flow();
    const places = arrangedPlaces(edits.sheetOf(doc, SHEET));
    const [first, hex, shown] = ids.map(id => places.get(id) as { x: number; y: number });
    // An Input is drawn 600 px wide, an op 300
    expect([first.x, hex.x, shown.x]).toEqual([0, 680, 1060]);
    expect(places.get(alone)?.x).toBe(0);
    // Below the view, the tallest of the first part: 346 px
    expect(places.get(alone)?.y).toBeGreaterThanOrEqual(346);
  });

  it('moves only the nodes named, off the others', () => {
    const { doc, ids, alone } = flow();
    // The Number input stays where the Input is: those arranged go beside it
    const places = arrangedAmong(edits.sheetOf(doc, SHEET), ids);
    expect([...places.keys()].sort()).toEqual([...ids].sort());
    expect(places.has(alone)).toBe(false);
    const [first] = ids.map(id => places.get(id) as { x: number; y: number });
    // Drawn 300 by 162 at 0, 0
    expect(first.x >= 300 || first.y >= 162 || first.x <= -600 || first.y <= -121).toBe(true);
  });
});
