/**
 * `edit_document`'s edits of a Words document: its sheets, a number sheet's value and width, and a
 * calculator sheet's nodes and wires, made by the app's own functions on the document's data and
 * the canvas's rule for a wire. All of them or none, as a BitsMixer document's
 */
import { nanoid } from 'nanoid';
import {
  isKnownNode,
  NODE_SUBTYPES,
  type CalculatorSheetV2,
  type NumberSheetV2,
  type Resolution,
  type SheetV2,
} from '../format/words';
import { say } from '../headless/texts';
import { createNumberSheet } from '../format/words';
import * as sheets from '../tools/words/edit/sheets';
import {
  setNumberResolution,
  setNumberSigns,
  setNumberValue,
} from '../tools/words/edit/number-sheet';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import { isNameable } from '../tools/words/domain/node-names';
import { naming } from '../tools/words/edit/node-name';
import { nameTaken, sameName } from '../utils/names';
import { edgeTo, samePort, socketsOf } from '../domain/edges';
import { besideWired, findFreeNear, rectsOverlap, type Rect } from '../domain/placement';
import { sameData } from '@utils/same-data';
import { estimatedSizes, type SizedNode } from '@/words/features/calculator/node-types/node-sizes';
import type { DrawnSizes } from '../tools/bitsmixer/edit/document-edits';
import { numberNodeEntry } from '@/words/features/calculator/node-types/number/entry';
import {
  isReferencedNumberNode,
  isTopSigned,
  isValueNumberNode,
} from '@/words/features/calculator/node-types/number/model';
import {
  getBitLength,
  getRequiredBitsForSigned,
  pickResolution,
} from '@ui/controls/compact-number/shared/utils';
import { isKind, NODE_MODELS } from '@/words/features/calculator/node-types/models';
import { getNodeConnectionDefinitions } from '@/words/features/calculator/helpers/connection-helpers';
import * as calculator from '@/words/stores/document/calculator-sheet';
import { droppedWire } from '@/words/features/calculator/helpers/wire-rules';
import {
  addedName,
  EditFailure,
  EditsRefused,
  endsGiven,
  fail,
  number,
  placeGiven,
  socketsGiven,
  strayField,
  text,
} from './bitsmixer-edits';

const NODE = ['sheet', 'node'];

/** Each edit and the fields it takes besides `do` */
const WORDS_FIELDS: Readonly<Record<string, readonly string[]>> = {
  add_sheet: ['type', 'name', 'as'],
  rename_sheet: ['sheet', 'name'],
  remove_sheet: ['sheet'],
  set_number: ['sheet', 'value'],
  set_width: ['sheet', 'bits'],
  add_node: ['sheet', 'type', 'operation', 'link', 'as', 'name', 'at'],
  remove_node: NODE,
  move_node: [...NODE, 'x', 'y'],
  name_node: [...NODE, 'name'],
  set_value: [...NODE, 'value'],
  set_sign: [...NODE, 'signed'],
  connect: ['sheet', 'from', 'to', 'fromSide', 'toSide'],
  disconnect: ['sheet', 'to'],
};

export const WORDS_EDITS = Object.keys(WORDS_FIELDS);

/** The widths a number sheet may have */
const WIDTHS: readonly number[] = [8, 16, 32, 64, 128, 256, 512, 1024];

/** The bits an integer needs; refused past the most a number here holds */
function bitsOf(int: bigint): number {
  const bits = int < 0n ? getRequiredBitsForSigned(int) : getBitLength(int);
  const most = WIDTHS[WIDTHS.length - 1];
  if (bits > most) fail('mcp.edits.words.most', { most, bits });
  return bits;
}

/** A whole number as text: decimal, or hex after 0x, binary after 0b; a minus before either */
function integerOf(value: unknown): bigint {
  const given = typeof value === 'number' ? String(value) : text(value, 'value');
  const trimmed = given.trim().replace(/_/g, '');
  const negative = trimmed.startsWith('-');
  const digits = negative ? trimmed.slice(1) : trimmed;
  if (!/^(0x[0-9a-f]+|0b[01]+|\d+)$/i.test(digits)) return fail('mcp.edits.words.integer');
  const int = BigInt(digits);
  return negative ? -int : int;
}

function operationCalled(given: unknown): string {
  const operation = text(given, 'operation');
  const known: readonly string[] = NODE_SUBTYPES.operation.known;
  return known.includes(operation)
    ? operation
    : fail('mcp.edits.words.noOperation', { operation, operations: known.join(', ') });
}

export interface WordsApplied {
  data: sheets.DocumentData;
  reply: {
    sheets?: Record<string, string>;
    nodes?: Record<string, string>;
    /** The nodes put where the edits say that lie over others */
    over?: { node: string; nodes: string[] }[];
  };
}

interface Found {
  sheet: string;
  id: string;
}

class Calls {
  readonly tempSheets = new Map<string, string>();
  readonly temp = new Map<string, { sheet: string; id: string }>();
  readonly reply: WordsApplied['reply'] = {};
  /** The nodes added with no place, in the order they were added */
  readonly unplaced: Found[] = [];
  /** The nodes the edits put somewhere, as they call them */
  readonly placed = new Map<string, Found>();

  constructor(public data: sheets.DocumentData) {}

  sheetCalled(given: unknown, type?: SheetV2['type']): SheetV2 {
    const list = sheets.sheetList(this.data);
    let found: SheetV2[];
    if (typeof given !== 'string' || !given) {
      const typed = type ? list.filter(s => s.type === type) : list;
      found = typed.length === 1 ? typed : [];
    } else {
      const temp = this.tempSheets.get(given);
      found = temp
        ? [this.data.sheets[temp]]
        : list.filter(s => s.id === given || sameName(s.displayName, given));
    }
    if (found.length !== 1)
      return fail('mcp.edits.noSheet', {
        given: typeof given === 'string' ? given : '',
        sheets: list.map(s => `“${s.displayName}”`).join(', '),
      });
    if (type && found[0].type !== type)
      return fail(`mcp.edits.words.${type === 'number' ? 'notNumber' : 'notCalculator'}`, {
        sheet: found[0].displayName,
      });
    return found[0];
  }

  calculatorOf(given: unknown): CalculatorSheetV2 {
    return this.sheetCalled(given, 'calculator') as CalculatorSheetV2;
  }

  nodeCalled(sheet: CalculatorSheetV2, given: unknown): CalculatorNode {
    if (typeof given !== 'string' || !given) return fail('mcp.edits.needsNode');
    const temp = this.temp.get(given);
    const nodes = sheet.nodes as CalculatorNode[];
    // SHEET/NODE, as a reply names the nodes it made
    const own = [sheet.id, sheet.displayName].find(name => given.startsWith(`${name}/`));
    const called = own === undefined ? given : given.slice(own.length + 1);
    const found = temp
      ? nodes.filter(n => n.id === temp.id)
      : nodes.filter(
          n =>
            n.id === called || (isKnownNode(n) && n.name !== undefined && sameName(n.name, called))
        );
    if (found.length === 1) return found[0];
    return fail(found.length ? 'mcp.edits.twoNodes' : 'mcp.edits.noNode', { given });
  }

  set(sheet: SheetV2): void {
    this.data = sheets.addSheet(this.data, sheet);
  }
}

/** A sheet's name, refused where it is empty or another sheet has it */
function sheetName(calls: Calls, given: unknown, but?: string): string {
  const name = text(given, 'name').trim();
  if (!name) fail('mcp.edits.refusals.sheetName');
  const others = sheets.sheetList(calls.data).filter(s => s.id !== but);
  if (
    nameTaken(
      name,
      others.map(s => s.displayName)
    )
  )
    fail('ui.names.sheetTaken', { name });
  return name;
}

/** Gives a node the name its title's editor would */
function nameNode(calls: Calls, sheet: CalculatorSheetV2, id: string, given: string): void {
  const nodes = sheet.nodes as CalculatorNode[];
  const node = nodes.find(n => n.id === id);
  if (given.trim() && !(node && isNameable(node))) fail('mcp.edits.refusals.cantName');
  const named = naming(nodes, id, given);
  if (named === null) return;
  if ('refused' in named) return fail(named.refused.key, named.refused.values);
  calls.set(calculator.setNodeName(sheet, id, named.name));
}

/** A port of a calculator node: `NODE.PORT`, or the node alone for its first output or first free input */
function portOf(
  calls: Calls,
  sheet: CalculatorSheetV2,
  given: unknown,
  side: 'in' | 'out'
): { node: string; port: string } {
  const raw = text(given, side === 'out' ? 'from' : 'to');
  let node: CalculatorNode;
  let port: string | undefined;
  try {
    node = calls.nodeCalled(sheet, raw);
  } catch (error) {
    const dot = raw.lastIndexOf('.');
    if (!(error instanceof EditFailure) || dot < 0) throw error;
    node = calls.nodeCalled(sheet, raw.slice(0, dot));
    port = raw.slice(dot + 1);
  }
  const ports = getNodeConnectionDefinitions(node).filter(p =>
    side === 'out' ? p.type === 'transmitter' : p.type === 'receiver'
  );
  const free = (id: string) =>
    side === 'out' || !sheet.edges.some(e => e.to.node === node.id && e.to.port === id);
  const chosen =
    port !== undefined ? ports.find(p => p.id === port) : (ports.find(p => free(p.id)) ?? ports[0]);
  if (!chosen)
    return fail('mcp.edits.noPort', {
      given: port ?? '',
      node: raw,
      ports: ports.map(p => p.id).join(', ') || '-',
    });
  return { node: node.id, port: chosen.id };
}

function applyOne(calls: Calls, edit: Record<string, unknown>, at: number): void {
  const stray = strayField(edit, WORDS_FIELDS);
  if (stray) fail('mcp.edits.strayField', { ...stray, edit: String(edit.do) });
  switch (edit.do) {
    case 'add_sheet': {
      const { type = 'number' } = edit;
      if (type !== 'number' && type !== 'calculator')
        return fail('mcp.edits.words.sheetType', { type: String(type) });
      const as = addedName(edit, at, calls.reply.sheets ?? {});
      const id = nanoid();
      const name = sheetName(calls, edit.name ?? sheets.nextSheetName(calls.data, type));
      calls.set(
        type === 'number' ? createNumberSheet(id, name) : sheets.createCalculatorSheet(id, name)
      );
      calls.tempSheets.set(as, id);
      calls.reply.sheets = { ...calls.reply.sheets, [as]: id };
      return;
    }
    case 'rename_sheet': {
      const sheet = calls.sheetCalled(edit.sheet);
      calls.data = sheets.renameSheet(calls.data, sheet.id, sheetName(calls, edit.name, sheet.id));
      return;
    }
    case 'remove_sheet': {
      const sheet = calls.sheetCalled(edit.sheet);
      if (calls.data.sheetOrder.length <= 1) fail('mcp.edits.refusals.lastSheet');
      const links = sheets.numberLinkCount(calls.data, sheet.id);
      if (links) fail('mcp.edits.words.linked', { sheet: sheet.displayName, count: links });
      calls.data = sheets.removeSheet(calls.data, sheet.id);
      return;
    }
    case 'set_number': {
      const sheet = calls.sheetCalled(edit.sheet, 'number') as NumberSheetV2;
      const int = integerOf(edit.value);
      const bits = bitsOf(int);
      if (bits > sheet.intResolution)
        fail('mcp.edits.words.tooWide', {
          sheet: sheet.displayName,
          width: sheet.intResolution,
          bits: pickResolution(bits),
        });
      calls.set(setNumberValue(sheet, int));
      return;
    }
    case 'set_width': {
      const sheet = calls.sheetCalled(edit.sheet, 'number') as NumberSheetV2;
      const bits = number(edit.bits, 'bits');
      if (!WIDTHS.includes(bits)) fail('mcp.edits.words.width', { widths: WIDTHS.join(', ') });
      calls.set(setNumberResolution(sheet, bits as Resolution));
      return;
    }
    case 'add_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      const kind = text(edit.type, 'type');
      if (!Object.keys(NODE_MODELS).includes(kind))
        return fail('mcp.edits.words.noKind', {
          type: kind,
          kinds: Object.keys(NODE_MODELS).join(', '),
        });
      const model = (NODE_MODELS as Record<string, { create(...args: unknown[]): CalculatorNode }>)[
        kind
      ];
      const as = addedName(edit, at, calls.reply.nodes ?? {});
      const place = placeGiven(edit.at, false);
      const link =
        kind === 'number' && edit.link !== undefined
          ? calls.sheetCalled(edit.link, 'number').id
          : null;
      const options =
        kind === 'number'
          ? { refId: link }
          : kind === 'operation'
            ? { operation: operationCalled(edit.operation) }
            : {};
      const node = model.create(place ?? { x: 0, y: 0 }, options);
      calls.set(calculator.addNode(sheet, node as never));
      const found = { sheet: sheet.id, id: node.id };
      calls.temp.set(as, found);
      if (place) calls.placed.set(as, found);
      else calls.unplaced.push(found);
      calls.reply.nodes = { ...calls.reply.nodes, [as]: `${sheet.id}/${node.id}` };
      if (edit.name !== undefined)
        nameNode(calls, calls.calculatorOf(sheet.id), node.id, text(edit.name, 'name'));
      return;
    }
    case 'remove_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      calls.set(calculator.removeNode(sheet, calls.nodeCalled(sheet, edit.node).id));
      return;
    }
    case 'move_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      const node = calls.nodeCalled(sheet, edit.node);
      calls.set(calculator.moveNode(sheet, node.id, number(edit.x, 'x'), number(edit.y, 'y')));
      // Put where the edit says: not placed again once all are made
      const waiting = calls.unplaced.findIndex(u => u.sheet === sheet.id && u.id === node.id);
      if (waiting >= 0) calls.unplaced.splice(waiting, 1);
      calls.placed.set(`${sheet.id}/${node.id}`, { sheet: sheet.id, id: node.id });
      return;
    }
    case 'name_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      nameNode(calls, sheet, calls.nodeCalled(sheet, edit.node).id, text(edit.name, 'name'));
      return;
    }
    case 'set_value': {
      const sheet = calls.calculatorOf(edit.sheet);
      const node = calls.nodeCalled(sheet, edit.node);
      if (!isKnownNode(node) || node.type !== 'number' || node.refId !== null)
        return fail('mcp.edits.words.notNumberNode', { node: String(edit.node) });
      const value = integerOf(edit.value);
      bitsOf(value);
      // As the node's own rows take what is typed in them: the width follows the value
      const { int, intResolution, signed } = numberNodeEntry(
        {
          int: node.int,
          intResolution: node.intResolution,
          signed: isTopSigned(node.signMap, node.intResolution),
        },
        { kind: /^\s*0[xb]/i.test(String(edit.value)) ? 'pattern' : 'decimal', value }
      );
      calls.set(
        calculator.setNumberNodeValue(sheet, node.id, {
          int,
          intResolution,
          ...(signed === isTopSigned(node.signMap, intResolution)
            ? {}
            : { signMap: { [`0:${intResolution}`]: signed } }),
        })
      );
      return;
    }
    case 'set_sign': {
      const sheet = calls.calculatorOf(edit.sheet);
      const node = calls.nodeCalled(sheet, edit.node);
      const { signed } = edit;
      if (typeof signed !== 'boolean')
        return fail('mcp.edits.refusals.param.bool', { param: 'signed' });
      if (isKind(node, 'monitor.number')) {
        calls.set(calculator.setMonitorSigned(sheet, node.id, signed));
        return;
      }
      if (isValueNumberNode(node)) {
        const signMap = { [`0:${node.intResolution}`]: signed };
        calls.set(calculator.setNumberNodeValue(sheet, node.id, { signMap }));
        return;
      }
      if (!isReferencedNumberNode(node))
        return fail('mcp.edits.words.noSign', { node: String(edit.node) });
      // A Number Link shows its sheet's number, so its sign is the sheet's
      const linked = calls.sheetCalled(node.refId, 'number') as NumberSheetV2;
      const signMap = { ...linked.signMap, [`0:${linked.intResolution}`]: signed };
      calls.set(setNumberSigns(linked, signMap));
      return;
    }
    case 'connect': {
      const sheet = calls.calculatorOf(edit.sheet);
      const from = portOf(calls, sheet, edit.from, 'out');
      const to = portOf(calls, sheet, edit.to, 'in');
      const sender = droppedWire(sheet.nodes as CalculatorNode[], sheet.edges, from, to, null);
      if (!sender) fail('mcp.edits.words.wire', { from: String(edit.from), to: String(edit.to) });
      const wire = { from: sender as typeof from, to };
      const ends = endsGiven(edit);
      const nodes = sheet.nodes as CalculatorNode[];
      const bend = (id: string) => nodes.find(n => n.id === id)?.type === 'reroute';
      if (ends.fromTwin && bend(wire.from.node))
        fail('mcp.edits.refusals.noSide', { side: 'bottom', usual: 'right' });
      if (ends.toTwin && bend(to.node))
        fail('mcp.edits.refusals.noSide', { side: 'top', usual: 'left' });
      // A calculator's nodes have no size before they are drawn: an end nobody chose stays at the
      // side, or where the same wire has it already
      const there = edgeTo(sheet.edges, to);
      const was = there && samePort(there.from, wire.from) ? socketsOf(there) : {};
      calls.set(calculator.connect(sheet, wire.from, to, socketsGiven({ ...was, ...ends })));
      return;
    }
    case 'disconnect': {
      const sheet = calls.calculatorOf(edit.sheet);
      const to = portOf(calls, sheet, edit.to, 'in');
      if (!sheet.edges.some(e => e.to.node === to.node && e.to.port === to.port))
        fail('mcp.edits.refusals.noWire');
      calls.set(calculator.disconnectReceiver(sheet, to));
      return;
    }
    default:
      fail('mcp.edits.unknownEdit', { given: String(edit.do), edits: WORDS_EDITS.join(', ') });
  }
}

const numbersIn = (data: sheets.DocumentData) =>
  new Map(sheets.sheetList(data).flatMap(s => (s.type === 'number' ? [[s.id, s] as const] : [])));

/** Where a calculator's nodes are, at the sizes a window draws them with or else will */
function rectsOf(
  sheet: CalculatorSheetV2,
  data: sheets.DocumentData,
  drawn: (node: CalculatorNode, bits: number) => readonly [number, number] | undefined
): Map<string, Rect> {
  const nodes = sheet.nodes as CalculatorNode[];
  const sizes = estimatedSizes(nodes, sheet.edges, numbersIn(data));
  return new Map(
    nodes.map(node => {
      const { bits, ...size } = sizes.get(node.id) as SizedNode;
      const [width, height] = drawn(node, bits) ?? [size.width, size.height];
      return [node.id, { x: node.x, y: node.y, width, height }];
    })
  );
}

/** The sizes a window draws nodes with, while they are still drawn so */
function drawnIn(data: sheets.DocumentData, drawn: DrawnSizes) {
  const known = new Map<
    string,
    { node: CalculatorNode; bits: number; size: readonly [number, number] }
  >();
  const numbers = numbersIn(data);
  for (const [id, sizes] of Object.entries(drawn)) {
    const sheet = data.sheets[id] as SheetV2 | undefined;
    if (sheet?.type !== 'calculator') continue;
    const nodes = sheet.nodes as CalculatorNode[];
    const was = estimatedSizes(nodes, sheet.edges, numbers);
    for (const node of nodes) {
      const size = sizes[node.id];
      if (size) known.set(node.id, { node, bits: was.get(node.id)?.bits ?? 0, size });
    }
  }
  return (node: CalculatorNode, bits: number) => {
    const one = known.get(node.id);
    if (one?.bits !== bits) return undefined;
    return sameData({ ...one.node, x: node.x, y: node.y }, node) ? one.size : undefined;
  };
}

/** Puts the nodes added with no place beside what they are wired to, and says which lie over others */
function settlePlaces(calls: Calls, drawn: ReturnType<typeof drawnIn>): void {
  const waiting = new Set(calls.unplaced.map(({ id }) => id));
  for (const { sheet: on, id } of calls.unplaced) {
    const sheet = calls.data.sheets[on] as SheetV2 | undefined;
    if (sheet?.type !== 'calculator') continue;
    const rects = rectsOf(sheet, calls.data, drawn);
    const size = rects.get(id);
    if (!size) continue;
    for (const other of waiting) rects.delete(other);
    waiting.delete(id);
    const { x, y } = findFreeNear(
      size,
      [...rects.values()],
      besideWired(id, size, rects, sheet.edges)
    );
    calls.set(calculator.moveNode(sheet, id, x, y));
  }
  const over = [...calls.placed].flatMap(([called, { sheet: on, id }]) => {
    const sheet = calls.data.sheets[on] as SheetV2 | undefined;
    if (sheet?.type !== 'calculator') return [];
    const rects = rectsOf(sheet, calls.data, drawn);
    const own = rects.get(id);
    if (!own) return [];
    const under = [...rects].filter(([other, rect]) => other !== id && rectsOverlap(own, rect));
    return under.length ? [{ node: called, nodes: under.map(([other]) => `${on}/${other}`) }] : [];
  });
  if (over.length) calls.reply.over = over;
}

/**
 * Makes every edit, in order, or throws `EditsRefused` for the first that can't be. `drawn`: the
 * sizes a window draws the nodes with
 */
export function applyWordsEdits(
  data: sheets.DocumentData,
  list: readonly unknown[],
  drawn: DrawnSizes = {}
): WordsApplied {
  const calls = new Calls(data);
  list.forEach((edit, at) => {
    const what =
      typeof (edit as { do?: unknown })?.do === 'string'
        ? String((edit as { do: string }).do)
        : '?';
    try {
      if (!edit || typeof edit !== 'object' || Array.isArray(edit))
        fail('mcp.edits.needsObject', { name: `edits[${at}]` });
      applyOne(calls, edit as Record<string, unknown>, at);
    } catch (error) {
      if (error instanceof EditFailure)
        throw new EditsRefused(at, what, say(error.key as 'mcp.edits.needsNode', error.values));
      throw error;
    }
  });
  settlePlaces(calls, drawnIn(data, drawn));
  return { data: calls.data, reply: calls.reply };
}
