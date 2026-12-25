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
import { NO_FRAMES } from '../format/common/frames';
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
import { arrangedAmong, arrangedPlaces } from '../domain/arrange';
import { arrangedOver, refittedFrames, type FrameOver, type NodeRects } from '../domain/frames';
import { edgeTo, samePort, type Edge, type PortRef } from '../domain/edges';
import { sidedEdges, WirePaths, type GivenEnds, type NodeDrawing } from '../domain/wire-paths';
import { sameData } from '@shared/utils/same-data';
import { nearestOnes } from '../headless/nearest';
import { catalogIds } from '../headless/catalog';
import { givenSwitch } from '../headless/words/inputs';
import { ValueProblem } from '../headless/document';
import { wordsDrawing } from '@shared/tools/words/edit/node-drawing';
import { estimatedSizes } from '@shared/tools/words/edit/node-sizes';
import type { DrawnSizes } from '../tools/bitsmixer/edit/document-edits';
import { numberNodeEntry } from '@shared/tools/words/node-types/number/entry';
import {
  isReferencedNumberNode,
  isTopSigned,
  isValueNumberNode,
} from '@shared/tools/words/node-types/number/model';
import {
  getBitLength,
  getRequiredBitsForSigned,
  pickResolution,
} from '@shared/utils/compact-number';
import { isKind } from '@shared/tools/words/node-types/models';
import { getNodeConnectionDefinitions } from '@shared/tools/words/edit/connection-helpers';
import * as calculator from '@shared/tools/words/edit/calculator-sheet';
import { droppedWire } from '@shared/tools/words/edit/wire-rules';
import {
  LINK_TYPE,
  newNodeOfType,
  NODE_TYPE_IDS,
  typeIdOf,
} from '@shared/tools/words/node-types/type-ids';
import {
  behindOn,
  placesOf,
  Placing,
  rectsOf,
  settle,
  type BehindWire,
  type Found,
  type NodeOver,
  type PlacedDocument,
} from './placing';
import { numbersIn, withParam, withParams, wiresGone } from './words-params';
import {
  addedName,
  EditsRefused,
  endsGiven,
  placeGiven,
  socketsGiven,
  strayField,
} from './bitsmixer-edits';
import { EditFailure, fail, number, text } from './edit-values';
import { FRAME_FIELDS, FrameEdits, overOn, type FramesAdded } from './frame-edits';

const NODE = ['sheet', 'node'];

/** Each edit and the fields it takes besides `do` */
const WORDS_FIELDS: Readonly<Record<string, readonly string[]>> = {
  add_sheet: ['type', 'name', 'as'],
  rename_sheet: ['sheet', 'name'],
  remove_sheet: ['sheet'],
  set_number: ['sheet', 'value'],
  set_width: ['sheet', 'bits'],
  add_node: ['sheet', 'type', 'operation', 'link', 'as', 'name', 'params', 'at'],
  remove_node: NODE,
  move_node: [...NODE, 'x', 'y'],
  name_node: [...NODE, 'name'],
  set_param: [...NODE, 'param', 'value'],
  set_value: [...NODE, 'value', 'bits'],
  set_sign: [...NODE, 'signed'],
  connect: ['sheet', 'from', 'to', 'fromSide', 'toSide'],
  disconnect: ['sheet', 'to'],
  ...FRAME_FIELDS,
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

function widthOf(given: unknown): Resolution {
  const bits = number(given, 'bits');
  if (!WIDTHS.includes(bits)) fail('mcp.edits.words.width', { widths: WIDTHS.join(', ') });
  return bits as Resolution;
}

/** A whole number as text: decimal, or hex after 0x, binary after 0b; a minus before either */
function integerOf(value: unknown): bigint {
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) fail('mcp.edits.words.asText');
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
    /** Where each node added is, and its size, by what `nodes` calls it */
    places?: ReturnType<typeof placesOf>;
    /** The nodes put where the edits say that lie over others */
    over?: NodeOver[];
    behind?: BehindWire[];
    frames?: FramesAdded;
    framesOver?: FrameOver[];
    /** The wires a setting took away with the ports it removed, by the edit's place */
    unwired?: { edit: number; from: string; to: string }[];
  };
}

const sheetNames = (list: readonly SheetV2[]) => list.map(s => `“${s.displayName}”`).join(', ');

class Calls {
  readonly tempSheets = new Map<string, string>();
  readonly temp = new Map<string, Found>();
  readonly reply: WordsApplied['reply'] = {};
  readonly placing = new Placing();
  readonly frames = new FrameEdits({
    sheets: () =>
      sheets
        .sheetList(this.data)
        .flatMap(({ type, id, displayName }) =>
          type === 'calculator' ? [{ id, name: displayName }] : []
        ),
    sheetCalled: given => this.calculatorOf(given).id,
    nodeCalled: (given, sheet) => {
      const on = this.calculatorOf(sheet);
      return { sheet: on.id, id: this.nodeCalled(on, given).id };
    },
    nodes: sheet => this.calculatorOf(sheet).nodes as CalculatorNode[],
    frames: sheet => {
      const on = this.data.sheets[sheet] as SheetV2 | undefined;
      return (on?.type === 'calculator' && on.frames) || NO_FRAMES;
    },
    setFrames: (sheet, frames) =>
      this.set(calculator.changeFrames(this.calculatorOf(sheet), () => frames)),
  });

  constructor(public data: sheets.DocumentData) {}

  sheetCalled(given: unknown, type?: SheetV2['type']): SheetV2 {
    const list = sheets.sheetList(this.data);
    let found: SheetV2[];
    if (typeof given !== 'string' || !given) {
      found = type ? list.filter(s => s.type === type) : list;
      if (type && !found.length)
        return fail(`mcp.edits.words.${type === 'number' ? 'noNumberSheet' : 'noCalculator'}`);
      if (found.length > 1) return fail('mcp.edits.whichSheet', { sheets: sheetNames(found) });
    } else {
      const temp = this.tempSheets.get(given);
      found = temp
        ? [this.data.sheets[temp]]
        : list.filter(s => s.id === given || sameName(s.displayName, given));
    }
    if (found.length !== 1)
      return fail('mcp.edits.noSheet', {
        given: typeof given === 'string' ? given : '',
        sheets: sheetNames(list),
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

  readonly numberSheet = (given: unknown): string => this.sheetCalled(given, 'number').id;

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
  if (given.trim() && node && !isNameable(node))
    fail('mcp.edits.words.cantName', { type: typeIdOf(node) ?? node.type });
  const named = naming(nodes, id, given);
  if (named === null) return;
  if ('refused' in named) return fail(named.refused.key, named.refused.values);
  calls.set(calculator.setNodeName(sheet, id, named.name));
}

/** A port by its id, or by the label its dot has: a range's is its bits, “8–15” */
function portNamed(ports: ReturnType<typeof getNodeConnectionDefinitions>, given: string) {
  const plain = (label: string) => label.replace(/[‒–—−]/g, '-');
  return (
    ports.find(p => p.id === given) ??
    ports.find(p => p.label !== undefined && sameName(plain(p.label), plain(given)))
  );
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
    port !== undefined ? portNamed(ports, port) : (ports.find(p => free(p.id)) ?? ports[0]);
  if (!chosen)
    return fail('mcp.edits.noPort', {
      given: port ?? '',
      node: port === undefined ? raw : raw.slice(0, -port.length - 1),
      ports: ports.map(p => p.id).join(', ') || '-',
    });
  return { node: node.id, port: chosen.id };
}

/** The id of the kind an `add_node` asks for: by its own id, or an operation beside its kind */
function typeGiven(edit: Record<string, unknown>): string {
  const given = text(edit.type, 'type');
  if (given === 'operation') return `operation.${operationCalled(edit.operation)}`;
  const type = given === 'number' && (edit.link ?? null) !== null ? LINK_TYPE : given;
  if (NODE_TYPE_IDS.includes(type)) return type;
  if (catalogIds('bitsmixer').includes(given))
    return fail('mcp.edits.words.bitsMixerType', { type: given });
  const near = nearestOnes(given, [...new Set([...NODE_TYPE_IDS, ...catalogIds()])], 5);
  return fail(near.length ? 'mcp.edits.words.noKindNear' : 'mcp.edits.words.noKind', {
    type: given,
    nearest: near.join(', '),
  });
}

/** Refuses a field that this one edit takes no notice of, as `strayField` those that none does */
function notTaken(edit: Record<string, unknown>, field: string): void {
  if ((edit[field] ?? null) === null) return;
  const fields = WORDS_FIELDS[String(edit.do)].filter(one => one !== field).join(', ');
  fail('mcp.edits.strayField', { edit: String(edit.do), field, fields });
}

function addNode(calls: Calls, edit: Record<string, unknown>, at: number): void {
  const sheet = calls.calculatorOf(edit.sheet);
  const type = typeGiven(edit);
  if (edit.type !== 'operation') notTaken(edit, 'operation');
  if (type !== LINK_TYPE) notTaken(edit, 'link');
  const { params = {} } = edit;
  if (!params || typeof params !== 'object' || Array.isArray(params))
    return fail('mcp.edits.needsObject', { name: 'params' });
  const as = addedName(edit, at, calls.reply.nodes ?? {});
  const place = placeGiven(edit.at, false);
  const link = edit.link ?? (params as { link?: unknown }).link;
  if ((link ?? null) !== null && (typeof link !== 'string' || !link))
    fail('mcp.edits.needsText', { name: 'link' });
  const node = newNodeOfType(
    type,
    place ?? { x: 0, y: 0 },
    type === LINK_TYPE ? calls.sheetCalled(link, 'number').id : null
  );
  calls.set(calculator.addNode(sheet, node as never));
  const found = { sheet: sheet.id, id: node.id };
  calls.temp.set(as, found);
  calls.placing.added(found, place !== null);
  calls.reply.nodes = { ...calls.reply.nodes, [as]: `${sheet.id}/${node.id}` };
  calls.data = withParams(calls.data, found, params, calls.numberSheet);
  if (edit.name !== undefined)
    nameNode(calls, calls.calculatorOf(sheet.id), node.id, text(edit.name, 'name'));
}

/** A Number's value, or whether a Switch is on */
function setValue(calls: Calls, edit: Record<string, unknown>): void {
  const sheet = calls.calculatorOf(edit.sheet);
  const node = calls.nodeCalled(sheet, edit.node);
  if (isKind(node, 'switch')) {
    notTaken(edit, 'bits');
    const { on } = givenSwitch(node, { text: String(edit.value) });
    calls.set(calculator.setSwitchNodeOn(sheet, node.id, on));
    return;
  }
  if (!isKnownNode(node) || node.type !== 'number' || node.refId !== null)
    return fail('mcp.edits.words.notNumberNode', { node: String(edit.node) });
  const value = integerOf(edit.value);
  const least = bitsOf(value);
  const isPattern = /^\s*0[xb]/i.test(String(edit.value));
  if (edit.bits !== undefined) {
    const bits = widthOf(edit.bits);
    const isSigned = value < 0n || (!isPattern && isTopSigned(node.signMap, node.intResolution));
    const needs = isSigned ? getRequiredBitsForSigned(value) : least;
    if (needs > bits) fail('mcp.edits.words.narrow', { bits, needs: pickResolution(needs) });
    const signed = value < 0n || isTopSigned(node.signMap, node.intResolution);
    const signMap = { [`0:${bits}`]: signed };
    calls.set(
      calculator.setNumberNodeValue(sheet, node.id, { int: value, intResolution: bits, signMap })
    );
    return;
  }
  // As the node's own rows take what is typed in them: the width follows the value
  const { int, intResolution, signed } = numberNodeEntry(
    {
      int: node.int,
      intResolution: node.intResolution,
      signed: isTopSigned(node.signMap, node.intResolution),
    },
    { kind: isPattern ? 'pattern' : 'decimal', value }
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
}

function setParam(calls: Calls, edit: Record<string, unknown>, at: number): void {
  const { id: sheet } = calls.calculatorOf(edit.sheet);
  const { id } = calls.nodeCalled(calls.calculatorOf(sheet), edit.node);
  if (edit.value === undefined) fail('mcp.edits.needsValue');
  const before = calls.data;
  const param = text(edit.param, 'param');
  calls.data = withParam(before, { sheet, id }, param, edit.value, calls.numberSheet);
  const port = (ref: PortRef) => `${sheet}/${ref.node}.${ref.port}`;
  const gone = wiresGone(before, calls.data, sheet).map(({ from, to }) => ({
    ...{ edit: at, from: port(from), to: port(to) },
  }));
  if (gone.length) calls.reply.unwired = [...(calls.reply.unwired ?? []), ...gone];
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
      calls.set(setNumberResolution(sheet, widthOf(edit.bits)));
      return;
    }
    case 'add_node':
      return addNode(calls, edit, at);
    case 'remove_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      calls.set(calculator.removeNode(sheet, calls.nodeCalled(sheet, edit.node).id));
      return;
    }
    case 'move_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      const node = calls.nodeCalled(sheet, edit.node);
      calls.set(calculator.moveNode(sheet, node.id, number(edit.x, 'x'), number(edit.y, 'y')));
      calls.placing.movedTo({ sheet: sheet.id, id: node.id });
      return;
    }
    case 'name_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      nameNode(calls, sheet, calls.nodeCalled(sheet, edit.node).id, text(edit.name, 'name'));
      return;
    }
    case 'set_param':
      return setParam(calls, edit, at);
    case 'set_value':
      return setValue(calls, edit);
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
      // An end nobody chose is where the same wire has it already, or else follows the places
      const there = edgeTo(sheet.edges, to);
      const same = there && samePort(there.from, wire.from) ? there : undefined;
      const had = same && { fromTwin: same.fromTwin === true, toTwin: same.toTwin === true };
      const chosen = { ...(same && calls.placing.madeEnds(sheet.id, same)), ...ends };
      calls.set(calculator.connect(sheet, wire.from, to, socketsGiven({ ...had, ...chosen })));
      calls.placing.made(sheet.id, wire.from, to, chosen, had);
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
    case 'add_frame':
      return calls.frames.add(edit, addedName(edit, at, calls.frames.added));
    case 'set_frame':
      return calls.frames.set(edit);
    case 'remove_frame':
      return calls.frames.remove(edit);
    default:
      fail('mcp.edits.unknownEdit', { given: String(edit.do), edits: WORDS_EDITS.join(', ') });
  }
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

/** A document's calculators as their placing asks for them: `data` is what a change of them leaves */
class PlacedSheets implements PlacedDocument<CalculatorNode, Edge> {
  /** Moving a node or a wire's end changes no size: each sheet's are worked out once */
  private readonly drawings = new Map<string, NodeDrawing<CalculatorNode>>();
  private readonly drawn: ReturnType<typeof drawnIn>;

  constructor(
    public data: sheets.DocumentData,
    private readonly before: sheets.DocumentData,
    drawn: DrawnSizes
  ) {
    this.drawn = drawnIn(before, drawn);
  }

  private calculator(id: string): CalculatorSheetV2 | undefined {
    const sheet = this.data.sheets[id] as SheetV2 | undefined;
    return sheet?.type === 'calculator' ? sheet : undefined;
  }

  sheet(id: string) {
    const on = this.calculator(id);
    if (!on) return undefined;
    const nodes = on.nodes as CalculatorNode[];
    const drawing =
      this.drawings.get(id) ?? wordsDrawing(nodes, on.edges, numbersIn(this.data), this.drawn);
    this.drawings.set(id, drawing);
    return { nodes, edges: on.edges, frames: on.frames ?? [], drawing };
  }

  touched(): string[] {
    return Object.keys(this.data.sheets).filter(
      id => this.data.sheets[id] !== this.before.sheets[id]
    );
  }

  move(sheet: string, id: string, x: number, y: number): void {
    const on = this.calculator(sheet);
    if (on) this.data = sheets.addSheet(this.data, calculator.moveNode(on, id, x, y));
  }

  side(sheet: string, given: (edge: Edge) => GivenEnds | null): void {
    const [on, shown] = [this.calculator(sheet), this.sheet(sheet)];
    if (!on || !shown) return;
    const edges = sidedEdges(on.edges, new WirePaths(shown.nodes, shown.drawing), given);
    if (edges !== on.edges) this.data = sheets.addSheet(this.data, { ...on, edges: [...edges] });
  }
}

/** Where the edits' nodes go and their wires' sides; the reply calls a node as the edits did */
function settlePlaces(calls: Calls, before: sheets.DocumentData, drawn: DrawnSizes): void {
  const placed = new PlacedSheets(calls.data, before, drawn);
  const { over, behind } = settle(calls.placing, placed, (sheet, node, rects) =>
    calls.frames.apart(sheet, node, rects)
  );
  calls.data = placed.data;
  const rects = (id: string): NodeRects => {
    const on = placed.sheet(id);
    return on ? rectsOf(on) : new Map();
  };
  calls.frames.settle(rects);
  const framesOver = calls.frames.over(rects);
  if (framesOver.length) calls.reply.framesOver = framesOver;
  if (Object.keys(calls.frames.added).length) calls.reply.frames = calls.frames.added;
  const { nodes } = calls.reply;
  if (nodes) calls.reply.places = placesOf(placed, nodes);
  const called = new Map(Object.entries(nodes ?? {}).map(([as, ref]) => [ref, as]));
  if (over.length)
    calls.reply.over = over.map(one => ({ ...one, node: called.get(one.node) ?? one.node }));
  if (behind.length) calls.reply.behind = behind;
}

/**
 * A calculator sheet arranged, whole or the nodes given; `moved` counts those that got another place
 */
export function arrangeWords(
  data: sheets.DocumentData,
  given: { sheet: unknown; nodes: readonly string[] | undefined },
  drawn: DrawnSizes = {}
): { data: sheets.DocumentData; moved: number; behind: BehindWire[]; framesOver: FrameOver[] } {
  const calls = new Calls(data);
  const on = arrangedSheet(calls, given.sheet, given.nodes?.[0]);
  const ids = given.nodes?.map(node => calls.nodeCalled(on, node).id);
  const placed = new PlacedSheets(data, data, drawn);
  const shown = placed.sheet(on.id) as NonNullable<ReturnType<PlacedSheets['sheet']>>;
  const before = rectsOf(shown);
  const places = ids
    ? arrangedAmong(shown, ids, shown.drawing)
    : arrangedPlaces(shown, shown.drawing);
  let moved = 0;
  for (const [id, at] of places) {
    const [x, y] = [Math.round(at.x), Math.round(at.y)];
    const node = shown.nodes.find(n => n.id === id);
    if (!node || (node.x === x && node.y === y)) continue;
    placed.move(on.id, id, x, y);
    moved++;
  }
  placed.side(on.id, ({ from, to }) => (places.has(from.node) || places.has(to.node) ? {} : null));
  const now = placed.sheet(on.id) as typeof shown;
  const sheet = placed.data.sheets[on.id] as CalculatorSheetV2;
  const framed = calculator.changeFrames(sheet, frames =>
    moved ? refittedFrames(frames, before, rectsOf(now), places) : frames
  );
  if (framed !== sheet) placed.data = sheets.addSheet(placed.data, framed);
  return {
    data: placed.data,
    moved,
    behind: behindOn(on.id, now, new Set(places.keys())),
    framesOver: arrangedOver(
      shown.frames,
      framed.frames ?? [],
      before,
      rectsOf(now),
      new Set(places.keys())
    ).map(over => overOn(on.id, over)),
  };
}

/** The sheet to arrange: the one named, or the only calculator, or the one `node` names before its / */
function arrangedSheet(calls: Calls, given: unknown, node = ''): CalculatorSheetV2 {
  const calculators = sheets.sheetList(calls.data).filter(s => s.type === 'calculator');
  const named =
    given === undefined || given === ''
      ? calculators.find(s => [s.id, s.displayName].some(name => node.startsWith(`${name}/`)))?.id
      : given;
  const sheet =
    named === undefined && calculators.length === 1 ? calculators[0] : calls.sheetCalled(named);
  return sheet.type === 'calculator'
    ? sheet
    : fail('mcp.edits.words.arrangeNumber', { sheet: sheet.displayName });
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
      if (error instanceof ValueProblem) throw new EditsRefused(at, what, error.message);
      throw error;
    }
  });
  settlePlaces(calls, data, drawn);
  return { data: calls.data, reply: calls.reply };
}
