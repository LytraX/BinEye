/**
 * The canvas's rules as an agent's edits meet them (document-edits.ts), each with its answer
 * written by hand. The rules' other tests are the stores': sheet-store (the types, loops, a wire
 * replaced, what a node starts with), converters, reroute, bypass, repeat, check, report.model,
 * template, tree, twin-sockets, open-chain (a Chain port's type), node-name, sheets-store, lists,
 * collapse
 */
import '@shared/i18n/init';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import { createManifest, parseManifest } from '@shared/format/bitsmixer';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { DECODE_TEXT } from '@shared/tools/bitsmixer/projection/converters';
import { TREE_ROOT, type TreeRow } from '@shared/tools/bitsmixer/projection/tree-rows';
import { rectOf } from '@shared/domain/arrange';
import { arrangedAmong, arrangedPlaces, placeNear } from './arrange';
import * as edits from './document-edits';
import { bmDrawing } from './node-drawing';
import { wiresBehind } from './wire-paths';
import { canWire, wireRefusal } from './wires';

registerOpTexts();

const at = { x: 0, y: 0 };
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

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

/** A chain that gives what it takes, values of `type` */
function passing(type: string): ChainDoc {
  const port = { x: 0, y: 0, order: 0, valueType: type };
  return {
    id: `ch-${type}`,
    defVersion: 1,
    hash: type,
    history: [],
    card: { name: 'Passing' },
    inputs: [{ port: 'i1', node: 'a' }],
    outputs: [{ port: 'o1', node: 'b' }],
    params: [],
    pair: { from: 'i1', to: 'o1' },
    sheet: {
      nodes: [
        { id: 'a', type: 'chainInput', port: 'i1', name: 'In', ...port },
        { id: 'b', type: 'chainOutput', port: 'o1', name: 'Out', ...port },
      ],
      edges: [{ from: { node: 'a', port: 'out' }, to: { node: 'b', port: 'in' } }],
    },
    sources: [],
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  } as unknown as ChainDoc;
}
const chain = (doc: edits.EditedDocument, type: string) => {
  const version = passing(type);
  return edits.addNode(doc, SHEET, { kind: 'chain', version, uses: [version] }, at);
};

/** A Tree record with these rows under its root, and wires into their cells from `from` */
function tree(doc: edits.EditedDocument, rows: TreeRow[], from: string, cells: string[]): string {
  const id = edits.addNode(doc, SHEET, { kind: 'tree' }, at);
  const root: TreeRow = { id: TREE_ROOT, parent: null, kind: 'object' };
  const sheet = edits.sheetOf(doc, SHEET);
  sheet.nodes = sheet.nodes.map(n =>
    n.id === id ? ({ ...n, rows: [root, ...rows] } as BmUiNode) : n
  );
  sheet.edges = [
    ...sheet.edges,
    ...cells.map(port => ({ from: { node: from, port: 'out' }, to: { node: id, port } })),
  ];
  return id;
}

function refused(edit: () => unknown): string {
  try {
    edit();
  } catch (error) {
    if (error instanceof edits.EditRefusal) return error.wire?.kind ?? error.reason;
    throw error;
  }
  return 'made';
}

it('a Request has an id that none has had: what came back goes by it', () => {
  const [doc, other] = [opened(), opened()];
  const ids = [doc, doc, other].map(to => edits.addNode(to, SHEET, { kind: 'request.http' }, at));
  for (const id of ids) expect(id).toMatch(/^request-[0-9a-f]{32}$/);
  expect(new Set(ids).size).toBe(3);
  expect(op(doc, 'encode.hex.encode')).toBe('n3');
});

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

describe('what follows a wire’s change', () => {
  it('a converter goes when what is wired in is text already', () => {
    const doc = opened();
    const [bytes, text] = [input(doc), op(doc, 'text.encoding.fix-mojibake')];
    const bend = edits.addNode(doc, SHEET, { kind: 'reroute' }, at);
    const shown = op(doc, 'text.encoding.fix-mojibake');
    wired(doc, bytes, bend);
    wired(doc, bend, shown);
    // An encoding chosen on the wire: only what isn't the default is kept on it
    const sheet = edits.sheetOf(doc, SHEET);
    const chosen = { op: DECODE_TEXT, params: { encoding: 'windows-1252' } };
    sheet.edges = sheet.edges.map(e => (e.to.node === shown ? { ...e, converter: chosen } : e));
    const converter = () =>
      edits.sheetOf(doc, SHEET).edges.find(e => e.to.node === shown)?.converter !== undefined;
    expect(converter()).toBe(true);
    wired(doc, text, bend);
    expect(converter()).toBe(false);
  });

  it('a Tree record’s cell is typed again when the node wired into it goes', () => {
    const doc = opened();
    const from = input(doc);
    const row: TreeRow = { id: 'r1', parent: TREE_ROOT, kind: 'text', name: 'a', wiredValue: true };
    const id = tree(doc, [row], from, ['r1:value']);
    edits.removeNode(doc, SHEET, from);
    const node = edits.nodeOf(doc, SHEET, id);
    expect(node.kind === 'tree' && node.rows[1].wiredValue).toBeUndefined();
  });

  it('a Template’s wire goes with its slot’s new name, and goes away with the slot', () => {
    const doc = opened();
    const [from, fill] = [input(doc), op(doc, 'text.template.fill')];
    const ports = () => edits.sheetOf(doc, SHEET).edges.map(e => e.to.port);
    edits.setParam(doc, SHEET, fill, 'template', 'Dear ${who},');
    wired(doc, from, fill, 'slot:who');
    edits.setParam(doc, SHEET, fill, 'template', 'Dear ${name},');
    expect(ports()).toEqual(['slot:name']);
    edits.setParam(doc, SHEET, fill, 'template', 'Dear all,');
    expect(ports()).toEqual([]);
  });
});

describe('ports with a rule of their own', () => {
  it('a chain’s list input takes that list, and no other', () => {
    const doc = opened();
    const to = chain(doc, 'list<bytes>');
    const list = (itemType: 'bytes' | 'text') => {
      const id = edits.addNode(doc, SHEET, { kind: 'input.list' }, at);
      const sheet = edits.sheetOf(doc, SHEET);
      sheet.nodes = sheet.nodes.map(n => (n.id === id ? ({ ...n, itemType } as BmUiNode) : n));
      return id;
    };
    expect(refused(() => wired(doc, list('bytes'), to, 'i1'))).toBe('made');
    expect(refused(() => wired(doc, list('text'), to, 'i1'))).toBe('types');
    expect(refused(() => wired(doc, input(doc), to, 'i1'))).toBe('types');
  });

  it('a Tree record takes 256 wires', () => {
    const rows = (count: number) =>
      Array.from({ length: count }, (_, i): TreeRow => {
        const cell = { id: `r${i}`, parent: TREE_ROOT, kind: 'null' as const };
        return i < 128 ? { ...cell, wiredName: true, wiredValue: true } : { ...cell, name: 'last' };
      });
    const asked = (wiredRows: number) => {
      const doc = opened();
      const from = input(doc);
      const id = tree(doc, rows(129).slice(128 - wiredRows), from, []);
      const sheet = edits.sheetOf(doc, SHEET);
      const ends = [
        { node: from, port: 'out' },
        { node: id, port: 'r128:value' },
      ] as const;
      return [canWire(sheet, ...ends, true), wireRefusal(sheet, ...ends, true)?.kind];
    };
    expect(asked(127)).toEqual([true, undefined]);
    expect(asked(128)).toEqual([false, 'treeSlots']);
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
    // Base58's alphabet has 58 letters
    ['encode.base58.encode', 'custom', 'abc', 'paramAlphabet', BASE58],
    // The node writes it from its slots' rules
    ['text.template.fill', 'slots', '[]', 'noParam', '[{"name":"name"}]'],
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
    ['encode.base64.decode', { text: true }, 'made'],
    // Query passes a record on, which is no text to stop at
    ['record.path.query', { until: 'count', text: true }, 'repeat.noText'],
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

  it('a chain is bypassed on the node the document keeps', () => {
    const doc = opened();
    const id = chain(doc, 'bytes');
    const kept = () => {
      const node = edits.nodeOf(doc, SHEET, id);
      return node.kind === 'chain' ? node.raw.bypass : 'no chain';
    };
    edits.setBypass(doc, SHEET, id, true);
    expect(kept()).toBe(true);
    edits.setBypass(doc, SHEET, id, false);
    expect(kept()).toBeUndefined();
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

  it('a Secret without a name is a new one, whichever sheet has the others', () => {
    const doc = opened();
    edits.addNode(doc, SHEET, { kind: 'secret' }, at);
    const other = edits.addSheet(doc, 'Keys');
    edits.addNode(doc, other, { kind: 'secret' }, at);
    expect(
      doc.sheets.flatMap(s => s.nodes.map(n => (n.kind === 'secret' ? n.name : n.kind)))
    ).toEqual(['SECRET', 'SECRET_2']);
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
    const places = arrangedPlaces(edits.sheetOf(doc, SHEET), edits.sourcesOf(doc));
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
    const places = arrangedAmong(edits.sheetOf(doc, SHEET), ids, edits.sourcesOf(doc));
    expect([...places.keys()].sort()).toEqual([...ids].sort());
    expect(places.has(alone)).toBe(false);
    const [first] = ids.map(id => places.get(id) as { x: number; y: number });
    // Drawn 300 by 162 at 0, 0
    expect(first.x >= 300 || first.y >= 162 || first.x <= -600 || first.y <= -121).toBe(true);
  });
});

describe('the sides of a wire', () => {
  const edge = (doc: edits.EditedDocument, i = 0) => edits.sheetOf(doc, SHEET).edges[i];
  const PLAIN = { from: { node: 'n1', port: 'out' }, to: { node: 'n2', port: 'in' } };
  /** Hex encode, drawn 300 by 170 at 0, 0, wired into a view at `to` */
  function pair(to: { x: number; y: number }) {
    const doc = opened();
    const ids = [op(doc, 'encode.hex.encode'), view(doc)];
    edits.moveNode(doc, SHEET, ids[1], to.x, to.y);
    wired(doc, ids[0], ids[1]);
    return { doc, ids };
  }
  const ANY = () => ({});

  it('follow the places where nobody chose: under it, bottom to top; beside it, the usual', () => {
    const { doc, ids } = pair({ x: 0, y: 250 });
    edits.sideWires(doc, SHEET, ANY);
    expect(edge(doc)).toMatchObject({ ...PLAIN, fromTwin: true, toTwin: true });
    edits.moveNode(doc, SHEET, ids[1], 380, 0);
    edits.sideWires(doc, SHEET, ANY);
    expect(edge(doc)).toEqual(PLAIN);
  });

  it('given, stay as given, each end on its own', () => {
    const { doc } = pair({ x: 0, y: 250 });
    edits.sideWires(doc, SHEET, () => ({ fromTwin: false }));
    expect(edge(doc)).toEqual({ ...PLAIN, toTwin: true });
  });

  it('of a wire nobody asked about stay', () => {
    const { doc } = pair({ x: 0, y: 250 });
    edits.sideWires(doc, SHEET, () => null);
    expect(edge(doc)).toEqual(PLAIN);
  });

  it('change when the same wire is made again, and its converter stays', () => {
    const doc = opened();
    const from = input(doc);
    const to = op(doc, 'text.encoding.fix-mojibake');
    wired(doc, from, to);
    const sheet = edits.sheetOf(doc, SHEET);
    const converter = { op: DECODE_TEXT, params: { encoding: 'windows-1252' } };
    sheet.edges = sheet.edges.map(e => ({ ...e, converter }));
    edits.connect(doc, SHEET, PLAIN.from, PLAIN.to, { toTwin: true });
    expect(edits.sheetOf(doc, SHEET).edges).toEqual([{ ...PLAIN, converter, toTwin: true }]);
  });

  it('a node without ports there is wired at its sides', () => {
    const doc = opened();
    const from = op(doc, 'encode.hex.encode');
    const bend = edits.addNode(doc, SHEET, { kind: 'reroute' }, { x: 100, y: 400 });
    const ends = [PLAIN.from, { node: bend, port: 'in' }] as const;
    expect(refused(() => edits.connect(doc, SHEET, ...ends, { toTwin: true }))).toBe('noSide');
    edits.connect(doc, SHEET, ...ends);
    edits.sideWires(doc, SHEET, ANY);
    expect(from).toBe('n1');
    expect(edge(doc)).toEqual({ from: PLAIN.from, to: ends[1], fromTwin: true });
  });
});

describe('a node’s size', () => {
  const sizeOf = (doc: edits.EditedDocument, id: string) => {
    const { width, height } = edits.nodeOf(doc, SHEET, id) as { width?: number; height?: number };
    return { width, height };
  };

  it('is set whole, or one side of it', () => {
    const doc = opened();
    const id = view(doc);
    edits.resizeNode(doc, SHEET, id, { width: 700, height: 400 });
    expect(sizeOf(doc, id)).toEqual({ width: 700, height: 400 });
    edits.resizeNode(doc, SHEET, id, { height: 300 });
    expect(sizeOf(doc, id)).toEqual({ width: 700, height: 300 });
  });

  it('under the least is refused with the least, and an op has none to set', () => {
    const doc = opened();
    const id = input(doc);
    const was = sizeOf(doc, id);
    try {
      edits.resizeNode(doc, SHEET, id, { width: 100 });
      throw new Error('made');
    } catch (error) {
      expect(error).toMatchObject({ reason: 'tooSmall', values: { side: 'width', least: 360 } });
    }
    expect(sizeOf(doc, id)).toEqual(was);
    const hash = op(doc, 'hash.sha2.digest');
    expect(refused(() => edits.resizeNode(doc, SHEET, hash, { width: 500 }))).toBe('cantResize');
  });
});

describe('a folded option', () => {
  const RC4 = 'cipher.rc4.crypt';
  const drawnAs = (doc: edits.EditedDocument, id: string) => {
    const drawing = bmDrawing(edits.sourcesOf(doc), edits.sheetOf(doc, SHEET).edges);
    const node = edits.nodeOf(doc, SHEET, id);
    const { height } = rectOf(node, drawing);
    return { height, dropAt: drawing.portHeight(node, height)('drop', 'in') };
  };
  const rc4WithNumber = () => {
    const doc = opened();
    const id = op(doc, RC4);
    const number = edits.addNode(doc, SHEET, { kind: 'input.number' }, at);
    return { doc, id, number };
  };

  it('takes its row while it is wired, and its port is on the row', () => {
    const { doc, id, number } = rc4WithNumber();
    const folded = drawnAs(doc, id);
    wired(doc, number, id, 'drop');
    const { height, dropAt } = drawnAs(doc, id);
    // The number's row as RC4 draws it, under More options and over the result's strip of 42
    expect(height - folded.height).toBe(32);
    expect(dropAt).toBeGreaterThan(height - 42 - 32 - 4);
    expect(dropAt).toBeLessThan(height - 42 - 4);
    edits.disconnect(doc, SHEET, { node: id, port: 'drop' });
    expect(drawnAs(doc, id)).toEqual(folded);
  });

  it('wired by an edit, the node no longer has the size a window drew it with', () => {
    const made = rc4WithNumber();
    const doc = edits.editDocument(edits.editedManifest(made.doc), true, {
      [SHEET]: { [made.id]: [349, 173] },
    });
    expect(drawnAs(doc, made.id).height).toBe(173);
    edits.moveNode(doc, SHEET, made.id, 500, 0);
    expect(drawnAs(doc, made.id).height).toBe(173);
    wired(doc, made.number, made.id, 'drop');
    expect(drawnAs(doc, made.id).height).toBeGreaterThan(200);
  });
});

describe('an output that is drawn while it is wired', () => {
  const DECODE = 'image.file.decode';
  const drawnAs = (doc: edits.EditedDocument, id: string) => {
    const drawing = bmDrawing(edits.sourcesOf(doc), edits.sheetOf(doc, SHEET).edges);
    const node = edits.nodeOf(doc, SHEET, id);
    const { height } = rectOf(node, drawing);
    return { height, portAt: drawing.portHeight(node, height)('orientation', 'out') };
  };
  const decodeAndTurn = () => {
    const doc = opened();
    return { doc, id: op(doc, DECODE), turn: op(doc, 'image.area.turn') };
  };
  const wire = (doc: edits.EditedDocument, from: string, to: string) =>
    edits.connect(
      doc,
      SHEET,
      { node: from, port: 'orientation' },
      { node: to, port: 'orientation' }
    );

  it('takes its row, and its port is on the row', () => {
    const { doc, id, turn } = decodeAndTurn();
    const { height } = drawnAs(doc, id);
    wire(doc, id, turn);
    // The last of the results' strips of 42
    expect(drawnAs(doc, id)).toEqual({ height: height + 42, portAt: height + 21 });
  });

  it('a window that drew the row already gave the size', () => {
    const made = decodeAndTurn();
    const doc = edits.editDocument(edits.editedManifest(made.doc), true, {
      [SHEET]: { [made.id]: [300, 236] },
    });
    wire(doc, made.id, made.turn);
    expect(drawnAs(doc, made.id).height).toBe(236);
  });
});

describe('a wire behind a node', () => {
  /** Hex encode at 0, 0 (300 by 170) into a view at 1000, 0, and an op of 300 at `x`, `y` */
  function three(x: number, y: number) {
    const doc = opened();
    const ids = [op(doc, 'encode.hex.encode'), view(doc), op(doc, 'encode.hex.encode')];
    edits.moveNode(doc, SHEET, ids[1], 1000, 0);
    edits.moveNode(doc, SHEET, ids[2], x, y);
    wired(doc, ids[0], ids[1]);
    return { ids, sheet: edits.sheetOf(doc, SHEET), sourceOf: edits.sourcesOf(doc) };
  }

  it('is named with the node, whichever of the three was put there', () => {
    const { ids, sheet, sourceOf } = three(500, 0);
    for (const id of ids)
      expect(wiresBehind(sheet, sourceOf, new Set([id]))).toEqual([
        { edge: sheet.edges[0], nodes: [ids[2]] },
      ]);
    expect(wiresBehind(sheet, sourceOf, new Set())).toEqual([]);
    expect(wiresBehind(sheet, sourceOf, new Set(), () => true)).toHaveLength(1);
  });

  it('isn’t where the wire passes beside it, or its edge by less than 16 px', () => {
    // The wire runs between 80 and 150 px down
    for (const y of [-300, 200]) {
      const { ids, sheet, sourceOf } = three(500, y);
      expect(wiresBehind(sheet, sourceOf, new Set(ids))).toEqual([]);
    }
  });

  it('that a new node can’t avoid doesn’t put it over another wire too', () => {
    const doc = opened();
    const [from, to, above, under, added] = Array.from({ length: 5 }, () =>
      op(doc, 'encode.hex.encode')
    );
    edits.moveNode(doc, SHEET, to, 5000, 0);
    edits.moveNode(doc, SHEET, above, 400, -600);
    edits.moveNode(doc, SHEET, under, 400, 500);
    // A wall between the two it is wired to
    const wall = view(doc);
    edits.moveNode(doc, SHEET, wall, 1500, -10000);
    edits.resizeNode(doc, SHEET, wall, { height: 20000 });
    wired(doc, from, added);
    wired(doc, added, to);
    const down = { fromTwin: true, toTwin: true } as const;
    edits.connect(doc, SHEET, { node: above, port: 'out' }, { node: under, port: 'in' }, down);
    const sheet = edits.sheetOf(doc, SHEET);
    const sourceOf = edits.sourcesOf(doc);
    const node = edits.nodeOf(doc, SHEET, added);
    const others = sheet.nodes.filter(n => n.id !== added);
    const place = placeNear(node, others, sheet.edges, sourceOf);
    edits.moveNode(doc, SHEET, added, place.x, place.y);
    const behind = wiresBehind(edits.sheetOf(doc, SHEET), sourceOf, new Set([added]));
    expect(behind.map(({ edge, nodes }) => [edge.from.node, nodes])).toEqual([[added, [wall]]]);
  });
});
