/**
 * `edit_document`'s edits of a BitsMixer document: each as the agent gives it, its nodes and sheets
 * found by their names, ids or the names it gave them earlier in the call (`as`), made by the
 * canvas's rules (tools/bitsmixer/edit/document-edits.ts). All of them or none: the first that is
 * refused stops the call, and says which it was and why
 */
import type { ChainDoc } from '../format/bitsmixer/schema';
import { NO_FRAMES } from '../format/common/frames';
import type { EdgeSockets, PortRef } from '../domain/edges';
import type { FrameOver, NodeRects } from '../domain/frames';
import type { GivenEnds } from '../domain/wire-paths';
import type { BmParam } from '../tools/bitsmixer/client/types';
import * as edits from '../tools/bitsmixer/edit/document-edits';
import { brokenBypass } from '../tools/bitsmixer/edit/bypass';
import { brokenRepeat } from '../tools/bitsmixer/edit/repeat';
import { bmDrawing } from '../tools/bitsmixer/edit/node-drawing';
import type { NewNode } from '../tools/bitsmixer/edit/new-node';
import { dropHintText } from '../tools/bitsmixer/edit/wire-words';
import { converterOf, firstOutputPort, waitsOn, portsOf } from '../tools/bitsmixer/edit/wires';
import { opTitle, specOf } from '../tools/bitsmixer/ops';
import { DECODE_LACKS } from '../tools/bitsmixer/projection/converters';
import { givenName } from '../tools/bitsmixer/projection/node-names';
import type { CheckRow } from '../tools/bitsmixer/projection/check';
import type {
  BmEdge,
  BmSheet,
  BmUiNode,
  NumberInputNode,
} from '../tools/bitsmixer/projection/sheet';
import { hexToBytes, parseHexInput } from '../utils/hex';
import { sameName } from '../utils/names';
import { typedIntoNumber, typedText } from '../headless/bitsmixer/inputs';
import { NO_LIST } from '../headless/bitsmixer/sheet-run';
import { runAnswers, wasRun } from '../headless/commands/run-result';
import { ToolRefusal } from './tool';
import { EditFailure, fail, number, text } from './edit-values';
import { FRAME_FIELDS, FrameEdits, type FramesAdded } from './frame-edits';
import { ValueProblem, type OpenDocument } from '../headless/document';
import { say } from '../headless/texts';
import { NODE_TYPE_IDS } from '@shared/tools/words/node-types/type-ids';
import { catalogIds } from '../headless/catalog';
import { nearestOnes } from '../headless/nearest';
import { ruleExample, ruleProblem } from './check-rules';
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
import { SECRET_FORMS } from '../tools/bitsmixer/projection/secret';
import { isFloatText, toFloatText } from '../tools/bitsmixer/projection/number-input';

/** The kinds of node an edit adds by `type`, besides an op's id */
const KINDS: Readonly<Record<string, NewNode>> = {
  input: { kind: 'input' },
  'input.hex': { kind: 'input', mode: 'hex' },
  'input.number': { kind: 'input.number' },
  'input.list': { kind: 'input.list' },
  file: { kind: 'file' },
  secret: { kind: 'secret' },
  reroute: { kind: 'reroute' },
  tree: { kind: 'tree' },
  'monitor.hex': { kind: 'monitor.hex' },
  'monitor.text': { kind: 'monitor.text' },
  'monitor.tree': { kind: 'monitor.tree' },
  'monitor.check': { kind: 'monitor.check' },
  'monitor.entropy': { kind: 'monitor.entropy' },
  'monitor.diff': { kind: 'monitor.diff' },
  'monitor.report': { kind: 'monitor.report' },
  'monitor.image': { kind: 'monitor.image' },
};

export const isBmKind = (type: string): boolean =>
  Object.prototype.hasOwnProperty.call(KINDS, type);

const NODE = ['node', 'sheet'];
const REPEAT_FIELDS = ['until', 'max', 'maxSize', 'pass', 'text'] as const;

/** Each edit and the fields it takes besides `do`: another is refused, not passed over */
const BM_FIELDS: Readonly<Record<string, readonly string[]>> = {
  add_node: ['type', 'sheet', 'as', 'name', 'form', 'params', 'at', 'width', 'height'],
  remove_node: NODE,
  move_node: [...NODE, 'x', 'y'],
  resize_node: [...NODE, 'width', 'height'],
  name_node: [...NODE, 'name'],
  set_param: [...NODE, 'param', 'value'],
  set_value: [...NODE, 'text', 'hex', 'number'],
  connect: ['sheet', 'from', 'to', 'fromSide', 'toSide'],
  disconnect: ['sheet', 'from', 'to'],
  repeat: [...NODE, 'on', ...REPEAT_FIELDS],
  bypass: [...NODE, 'on'],
  report_text: [...NODE, 'text'],
  template_text: [...NODE, 'text'],
  add_check_rule: [...NODE, 'rule', 'as'],
  remove_check_rule: [...NODE, 'rule'],
  add_sheet: ['name', 'as'],
  rename_sheet: ['sheet', 'name'],
  remove_sheet: ['sheet'],
  remove_chain: ['chain'],
  ...FRAME_FIELDS,
};

export const BM_EDITS = Object.keys(BM_FIELDS);

/** The first field of `edit` its kind doesn't take */
export function strayField(
  edit: Record<string, unknown>,
  fields: Readonly<Record<string, readonly string[]>>
): { field: string; fields: string } | null {
  const known = fields[String(edit.do)];
  if (!known) return null;
  const stray = Object.keys(edit).find(field => field !== 'do' && !known.includes(field));
  return stray === undefined ? null : { field: stray, fields: known.join(', ') };
}

/** What a call's edits did: the ids of what they added, and the converters wires went through */
export interface BmApplied {
  nodes: Record<string, string>;
  sheets: Record<string, string>;
  rules: Record<string, string>;
  converters: { edit: number; wire: string; converter: string }[];
  /** Where each node added is, and its size, by what `nodes` calls it */
  places: ReturnType<typeof placesOf>;
  over: NodeOver[];
  behind: BehindWire[];
  frames: FramesAdded;
  framesOver: FrameOver[];
}

/** The document as its placing asks for it */
const placedIn = (doc: edits.EditedDocument): PlacedDocument<BmUiNode, BmEdge> => ({
  sheet(id) {
    const on = doc.sheets.find(s => s.id === id);
    return on && { ...on, drawing: bmDrawing(edits.sourcesOf(doc), on.edges) };
  },
  touched: () => doc.sheets.flatMap(({ id }) => (doc.touched.has(id) ? [id] : [])),
  move: (sheet, id, x, y) => edits.moveNode(doc, sheet, id, x, y),
  side: (sheet, given) => edits.sideWires(doc, sheet, given),
});

/** Where the nodes of a sheet are, at the sizes they'll be drawn at */
export function nodeRects(doc: edits.EditedDocument, sheet: string): NodeRects {
  const on = placedIn(doc).sheet(sheet);
  return on ? rectsOf(on) : new Map();
}

/** The wires of a sheet that pass behind nodes of `placed`, or join one and pass behind any */
export function behindIn(
  doc: edits.EditedDocument,
  sheet: string,
  placed: ReadonlySet<string>
): BehindWire[] {
  const on = placedIn(doc).sheet(sheet);
  return on ? behindOn(sheet, on, placed) : [];
}

/**
 * What the reply calls what an edit adds: its `as`, or its place in the list. An `as` of digits
 * would be another edit's place
 */
export function addedName(edit: Record<string, unknown>, at: number, given: object): string {
  const { as } = edit;
  if (as === undefined || as === '') return `${at}`;
  const name = text(as, 'as');
  if (/^\d+$/.test(name)) fail('mcp.edits.asNumber', { as: name });
  if (Object.keys(given).includes(name)) fail('mcp.edits.asTwice', { as: name });
  return name;
}

/** The call's names and what it added, as its edits go */
class Calls {
  readonly temp = new Map<string, Found>();
  readonly tempSheets = new Map<string, string>();
  readonly placing = new Placing();
  readonly frames = new FrameEdits({
    sheets: () => this.doc.sheets.map(({ id, displayName }) => ({ id, name: displayName })),
    sheetCalled: given => this.sheetCalled(given),
    nodeCalled: (given, sheet) => this.nodeCalled(given, sheet),
    nodes: sheet => edits.sheetOf(this.doc, sheet).nodes,
    frames: sheet => this.doc.sheets.find(({ id }) => id === sheet)?.frames ?? NO_FRAMES,
    setFrames: (sheet, frames) => edits.setFrames(this.doc, sheet, frames),
  });
  readonly applied: BmApplied = {
    nodes: {},
    sheets: {},
    rules: {},
    converters: [],
    places: {},
    over: [],
    behind: [],
    framesOver: [],
    frames: this.frames.added,
  };

  constructor(readonly doc: edits.EditedDocument) {}

  sheetCalled(text: unknown): string {
    if (typeof text !== 'string' || !text) {
      if (this.doc.sheets.length === 1) return this.doc.sheets[0].id;
      return fail('mcp.edits.whichSheet', { sheets: this.sheetNames() });
    }
    const temp = this.tempSheets.get(text);
    if (temp) return temp;
    const found = this.doc.sheets.filter(s => s.id === text || sameName(s.displayName, text));
    if (found.length === 1) return found[0].id;
    return fail('mcp.edits.noSheet', { given: text, sheets: this.sheetNames() });
  }

  private sheetNames(): string {
    return this.doc.sheets.map(s => `“${s.displayName}”`).join(', ');
  }

  /** The id of a chain of the document, by its name or its id */
  chainCalled(text: unknown): string {
    if (typeof text !== 'string' || !text) return fail('mcp.edits.needsChain');
    const { versions, unreadable } = edits.heldChains(this.doc);
    const all = [...versions, ...(unreadable as Partial<ChainDoc>[])].flatMap(one =>
      typeof one?.id === 'string' ? [{ id: one.id, name: one.card?.name ?? one.id }] : []
    );
    if (all.some(one => one.id === text)) return text;
    const found = [...new Set(all.filter(one => sameName(one.name, text)).map(one => one.id))];
    if (found.length === 1) return found[0];
    if (found.length) return fail('mcp.edits.twoChains', { given: text, ids: found.join(', ') });
    const names = [...new Set(all.map(one => `“${one.name}”`))];
    return names.length
      ? fail('mcp.edits.noChain', { given: text, chains: names.join(', ') })
      : fail('mcp.edits.noChains', { given: text });
  }

  /** A node by `SHEET/NODE`, or in `sheet` (or the only sheet) by its id, its name or `as` */
  nodeCalled(text: unknown, sheet?: unknown): Found {
    if (typeof text !== 'string' || !text) return fail('mcp.edits.needsNode');
    const temp = this.temp.get(text);
    if (temp) return temp;
    const isNode = (n: BmUiNode, given: string) =>
      n.id === given || (givenName(n) !== undefined && sameName(givenName(n) as string, given));
    const found: Found[] = [];
    for (let at = text.indexOf('/'); at >= 0; at = text.indexOf('/', at + 1)) {
      const [s, n] = [text.slice(0, at), text.slice(at + 1)];
      const named = this.temp.get(n);
      const sheetOfTemp = named && edits.sheetOf(this.doc, named.sheet);
      // A name the call gave comes before a node's of the document
      if (named && sheetOfTemp && (sheetOfTemp.id === s || sameName(sheetOfTemp.displayName, s)))
        return named;
      for (const one of this.doc.sheets)
        if (one.id === s || sameName(one.displayName, s))
          for (const node of one.nodes)
            if (isNode(node, n)) found.push({ sheet: one.id, id: node.id });
    }
    if (!found.length) {
      const sheets =
        sheet === undefined && this.doc.sheets.length > 1
          ? this.doc.sheets
          : [edits.sheetOf(this.doc, this.sheetCalled(sheet))];
      for (const one of sheets)
        for (const node of one.nodes)
          if (isNode(node, text)) found.push({ sheet: one.id, id: node.id });
    }
    if (found.length === 1) return found[0];
    if (found.length) return fail('mcp.edits.twoNodes', { given: text });
    return fail('mcp.edits.noNode', { given: text });
  }

  /** A port: `NODE.PORT`, or a node alone for its first output, or its first free input */
  portCalled(text: unknown, side: 'in' | 'out', sheet?: unknown): Found & { port: string } {
    if (typeof text !== 'string' || !text) return fail('mcp.edits.needsNode');
    let node: Found | null = null;
    let port: string | undefined;
    try {
      node = this.nodeCalled(text, sheet);
    } catch (error) {
      const dot = text.lastIndexOf('.');
      if (!(error instanceof EditFailure) || dot < 0) throw error;
      node = this.nodeCalled(text.slice(0, dot), sheet);
      port = text.slice(dot + 1);
    }
    const at = edits.nodeOf(this.doc, node.sheet, node.id);
    const ports = portsOf(at).filter(p => p.direction === side);
    if (port !== undefined) {
      const named = ports.find(p => p.id === port || (p.label && sameName(p.label, port)));
      if (!named)
        return fail('mcp.edits.noPort', {
          given: port,
          node: text.slice(0, text.lastIndexOf('.')),
          ports: ports.map(p => p.id).join(', ') || '-',
        });
      return { ...node, port: named.id };
    }
    if (side === 'out') {
      const first = firstOutputPort(at) ?? ports[0]?.id;
      if (!first) return fail('mcp.edits.noOutputs', { node: text });
      return { ...node, port: first };
    }
    const { edges } = edits.sheetOf(this.doc, node.sheet);
    const free = ports.find(p => !edges.some(e => e.to.node === node.id && e.to.port === p.id));
    const chosen = free ?? ports[0];
    if (!chosen) return fail('mcp.edits.noInputs', { node: text });
    return { ...node, port: chosen.id };
  }
}

/** The first field of an object inside an edit that isn't one of `fields` is refused by its name */
function onlyFields(name: string, given: object, fields: readonly string[]): void {
  const field = Object.keys(given).find(one => !fields.includes(one));
  if (field !== undefined)
    fail('mcp.edits.strayField', { edit: name, field, fields: fields.join(', ') });
}

/** An `at`: where a node added goes, or null without one. Only a place: `sized` says where a size goes */
export function placeGiven(at: unknown, sized: boolean): { x: number; y: number } | null {
  if (at === undefined || at === null) return null;
  if (typeof at !== 'object' || Array.isArray(at)) return fail('mcp.edits.needsPlace');
  const { width, height } = at as { width?: unknown; height?: unknown };
  if (sized && (width !== undefined || height !== undefined))
    fail('mcp.edits.sizeInAt', { field: width === undefined ? 'height' : 'width' });
  onlyFields('at', at, ['x', 'y']);
  const { x, y } = at as { x?: unknown; y?: unknown };
  return { x: number(x, 'at.x'), y: number(y, 'at.y') };
}

const SIDES = {
  fromSide: ['right', 'bottom'],
  toSide: ['left', 'top'],
} as const;

/** The ends of a wire that `connect` chooses, by its `fromSide` and `toSide` */
export function endsGiven(edit: Record<string, unknown>): GivenEnds {
  const twin = (field: keyof typeof SIDES): boolean | undefined => {
    const given = edit[field];
    if (given === undefined || given === null) return undefined;
    const [usual, other] = SIDES[field];
    if (given !== usual && given !== other)
      return fail('mcp.edits.side', { field, sides: `${usual}, ${other}` });
    return given === other;
  };
  const [fromTwin, toTwin] = [twin('fromSide'), twin('toSide')];
  return {
    ...(fromTwin === undefined ? {} : { fromTwin }),
    ...(toTwin === undefined ? {} : { toTwin }),
  };
}

/** The sockets of the ends chosen, the others at the sides */
export const socketsGiven = ({ fromTwin, toTwin }: GivenEnds): EdgeSockets => ({
  ...(fromTwin ? { fromTwin } : {}),
  ...(toTwin ? { toTwin } : {}),
});

/** A width and a height given beside each other, either alone too */
function sizeGiven(edit: Record<string, unknown>): { width?: number; height?: number } | null {
  const size = Object.fromEntries(
    ['width', 'height'].flatMap(side =>
      edit[side] === undefined ? [] : [[side, number(edit[side], side)]]
    )
  );
  return Object.keys(size).length ? size : null;
}

/** Where a node is, in its sheet's words: “Name” or its id, and the sheet's name */
function nodeWords(doc: edits.EditedDocument, { sheet, id }: Found): string {
  const node = edits.nodeOf(doc, sheet, id);
  const name = givenName(node);
  const where = edits.sheetOf(doc, sheet).displayName;
  return name ? `${where}/${name}` : `${where}/${id}`;
}

function addNode(calls: Calls, edit: Record<string, unknown>, at: number): void {
  const { doc } = calls;
  const type = text(edit.type, 'type');
  const sheet = calls.sheetCalled(edit.sheet);
  let node: NewNode | undefined = KINDS[type];
  if (!node && specOf(type)) {
    const params = edit.params;
    if (params !== undefined && (typeof params !== 'object' || params === null))
      fail('mcp.edits.needsObject', { name: 'params' });
    node = { kind: 'op', op: type };
  }
  if (!node) {
    const chain = doc.pool.find(
      c => c.id === type || (c.card?.name !== undefined && sameName(c.card.name, type))
    );
    if (chain) node = { kind: 'chain', version: chain, uses: doc.pool };
  }
  if (!node) {
    if (NODE_TYPE_IDS.includes(type)) return fail('mcp.edits.wordsType', { type });
    if (type === 'variables') return fail('mcp.edits.variables');
    // A Save node is the app's alone to add, though it has a page
    const others = catalogIds().filter(id => id !== 'monitor.save');
    const near = nearestOnes(type, [...new Set([...Object.keys(KINDS), ...others])], 5);
    return fail(near.length ? 'mcp.edits.noTypeNear' : 'mcp.edits.noType', {
      type,
      nearest: near.join(', '),
    });
  }
  if (node.kind !== 'op' && edit.params !== undefined) fail('mcp.edits.noParams', { type });
  if (edit.form !== undefined) {
    const form = SECRET_FORMS.find(one => one === edit.form);
    if (node.kind !== 'secret' || !form) return fail('mcp.edits.badForm');
    node = { kind: 'secret', form };
  }
  const place = placeGiven(edit.at, true);
  const size = sizeGiven(edit);
  const id = edits.addNode(
    doc,
    sheet,
    node as Parameters<typeof edits.addNode>[2],
    place ?? { x: 0, y: 0 }
  );
  const found = { sheet, id };
  calls.placing.added(found, place !== null);
  if (size) edits.resizeNode(doc, sheet, id, size);
  const as = addedName(edit, at, calls.applied.nodes);
  if (edit.as) calls.temp.set(as, found);
  calls.applied.nodes[as] = `${sheet}/${id}`;
  if (node.kind === 'op' && edit.params && typeof edit.params === 'object')
    for (const [param, value] of Object.entries(edit.params as Record<string, BmParam>))
      edits.setParam(doc, sheet, id, param, value);
  if (edit.name !== undefined) edits.nameNode(doc, sheet, id, text(edit.name, 'name'));
}

/**
 * A Number input's fields with a number typed into it. An integer's field takes no fraction: the
 * node's Float is chosen first, as the app has it
 */
function typedNumberFields(node: NumberInputNode, given: string) {
  const fraction =
    !isFloatText(node.text) && isFloatText(given) && Number.isFinite(Number(given || 'no'));
  const into = fraction ? { ...node, text: toFloatText(node) } : node;
  const { text, bits, signed, widthChosen } = typedIntoNumber(into, { text: given });
  return { text, bits, signed, widthChosen };
}

/** An Input's value: its text, its bytes as hex, a List's lines, or a Number input's number */
async function setValue(calls: Calls, edit: Record<string, unknown>): Promise<void> {
  const { doc } = calls;
  const { sheet, id } = calls.nodeCalled(edit.node, edit.sheet);
  const called = edits.nodeOf(doc, sheet, id);
  if (called.kind === 'secret') fail('mcp.edits.secretValue', { name: called.name });
  if (called.kind === 'variables') fail('mcp.edits.variables');
  const given = ['text', 'hex', 'number'].filter(field => edit[field] !== undefined);
  if (given.length !== 1) fail('mcp.edits.oneValue');
  if (edit.number !== undefined) {
    const node = edits.nodeOf(doc, sheet, id);
    if (node.kind !== 'input.number') throw new edits.EditRefusal('notInput', { node: id });
    const number =
      typeof edit.number === 'number' ? String(edit.number) : text(edit.number, 'number');
    return edits.setNumberInput(doc, sheet, id, typedNumberFields(node, number.trim()));
  }
  if (edit.hex !== undefined) {
    if (edits.nodeOf(doc, sheet, id).kind === 'input.list') fail('mcp.edits.listHex');
    const hex = parseHexInput(text(edit.hex, 'hex')) ?? fail('mcp.edits.badHex');
    return edits.setInputValue(doc, sheet, id, hexToBytes(hex), 'hex');
  }
  const bytes = await typedText(text(edit.text, 'text'), edits.inputSource(doc, sheet, id));
  return edits.setInputValue(doc, sheet, id, bytes, 'text');
}

function connect(calls: Calls, edit: Record<string, unknown>, at: number): void {
  const from = calls.portCalled(edit.from, 'out', edit.sheet);
  const to = calls.portCalled(edit.to, 'in', edit.sheet);
  if (from.sheet !== to.sheet) fail('mcp.edits.twoSheets');
  const fromRef: PortRef = { node: from.id, port: from.port };
  const toRef: PortRef = { node: to.id, port: to.port };
  const ends = endsGiven(edit);
  const converted = edits.connect(calls.doc, from.sheet, fromRef, toRef, socketsGiven(ends));
  calls.placing.made(from.sheet, fromRef, toRef, ends);
  if (converted) {
    const sheet = edits.sheetOf(calls.doc, from.sheet);
    const edge = sheet.edges.find(e => e.to.node === to.id && e.to.port === to.port);
    const op = edge && converterOf(sheet as BmSheet, edge)?.op;
    calls.applied.converters.push({
      edit: at,
      wire: `${nodeWords(calls.doc, from)}.${from.port} → ${nodeWords(calls.doc, to)}.${to.port}`,
      converter: op ? opTitle(op) : '',
    });
  }
}

function applyOne(calls: Calls, edit: Record<string, unknown>, at: number): void | Promise<void> {
  const { doc } = calls;
  const stray = strayField(edit, BM_FIELDS);
  if (stray) fail('mcp.edits.strayField', { ...stray, edit: String(edit.do) });
  const node = () => calls.nodeCalled(edit.node, edit.sheet);
  switch (edit.do) {
    case 'add_node':
      return addNode(calls, edit, at);
    case 'remove_node': {
      const { sheet, id } = node();
      return edits.removeNode(doc, sheet, id);
    }
    case 'move_node': {
      const { sheet, id } = node();
      calls.placing.movedTo({ sheet, id });
      return edits.moveNode(doc, sheet, id, number(edit.x, 'x'), number(edit.y, 'y'));
    }
    case 'resize_node': {
      const { sheet, id } = node();
      const size = sizeGiven(edit) ?? fail('mcp.edits.needsSize');
      edits.resizeNode(doc, sheet, id, size);
      calls.placing.resized({ sheet, id });
      return;
    }
    case 'name_node': {
      const { sheet, id } = node();
      return edits.nameNode(doc, sheet, id, text(edit.name, 'name'));
    }
    case 'set_param': {
      const { sheet, id } = node();
      if (edit.value === undefined) fail('mcp.edits.needsValue');
      return edits.setParam(doc, sheet, id, text(edit.param, 'param'), edit.value as BmParam);
    }
    case 'set_value':
      return setValue(calls, edit);
    case 'connect':
      return connect(calls, edit, at);
    case 'disconnect': {
      const to = calls.portCalled(edit.to, 'in', edit.sheet);
      const from =
        edit.from === undefined ? undefined : calls.portCalled(edit.from, 'out', edit.sheet);
      return edits.disconnect(
        doc,
        to.sheet,
        { node: to.id, port: to.port },
        from && { node: from.id, port: from.port }
      );
    }
    case 'repeat': {
      const { sheet, id } = node();
      const mode = Object.fromEntries(
        REPEAT_FIELDS.flatMap(field => (edit[field] === undefined ? [] : [[field, edit[field]]]))
      );
      return edits.setRepeat(doc, sheet, id, edit.on !== false, mode);
    }
    case 'bypass': {
      const { sheet, id } = node();
      return edits.setBypass(doc, sheet, id, edit.on !== false);
    }
    case 'report_text': {
      const { sheet, id } = node();
      return edits.editReport(doc, sheet, id, { text: text(edit.text, 'text') });
    }
    case 'template_text': {
      const { sheet, id } = node();
      const found = edits.nodeOf(doc, sheet, id);
      if (found.kind !== 'op' || found.op !== 'text.template.fill')
        fail('mcp.edits.notTemplate', { node: String(edit.node) });
      return edits.setParam(doc, sheet, id, 'template', text(edit.text, 'text'));
    }
    case 'add_check_rule': {
      const { sheet, id } = node();
      const rule = edit.rule;
      if (!rule || typeof rule !== 'object' || Array.isArray(rule))
        return fail('mcp.edits.needsRule', { example: ruleExample() });
      // A rule read from a document comes with its id there: the one added gets its own
      const { id: _id, ...given } = rule as Record<string, unknown>;
      void _id;
      const problem = ruleProblem(given, edits.sheetOf(doc, sheet), id);
      if (problem !== null) throw new ValueProblem(problem);
      const as = addedName(edit, at, calls.applied.rules);
      calls.applied.rules[as] = edits.addCheckRow(
        doc,
        sheet,
        id,
        given as unknown as Omit<CheckRow, 'id'>
      );
      return;
    }
    case 'remove_check_rule': {
      const { sheet, id } = node();
      return edits.removeCheckRow(doc, sheet, id, text(edit.rule, 'rule'));
    }
    case 'add_sheet': {
      const as = addedName(edit, at, calls.applied.sheets);
      const id = edits.addSheet(doc, edit.name === undefined ? undefined : text(edit.name, 'name'));
      calls.tempSheets.set(as, id);
      calls.applied.sheets[as] = id;
      return;
    }
    case 'rename_sheet':
      return edits.renameSheet(doc, calls.sheetCalled(edit.sheet), text(edit.name, 'name'));
    case 'remove_sheet':
      return edits.removeSheet(doc, calls.sheetCalled(edit.sheet));
    case 'remove_chain':
      return edits.removeChain(
        doc,
        calls.chainCalled(edit.chain),
        say('tools.bitsmixer.picker.chains.unreadableHolder')
      );
    case 'add_frame':
      return calls.frames.add(edit, addedName(edit, at, calls.applied.frames));
    case 'set_frame':
      return calls.frames.set(edit);
    case 'remove_frame':
      return calls.frames.remove(edit);
    default:
      return fail('mcp.edits.unknownEdit', { given: String(edit.do), edits: BM_EDITS.join(', ') });
  }
}

/** A refusal of the shared rules, in the words the canvas and the name editor use */
function refusalWords(error: edits.EditRefusal): string {
  if (error.wire)
    return dropHintText(say as (key: string) => string, error.wire, String(error.values.target));
  if (error.said) return say(error.said.key as 'mcp.edits.needsNode', { ...error.said.values });
  return say(`mcp.edits.refusals.${error.reason}` as 'mcp.edits.needsNode', error.values);
}

/** Why the call's edit `at` failed, in a sentence for the agent */
export class EditsRefused extends Error {
  constructor(
    readonly at: number,
    readonly what: string,
    readonly why: string
  ) {
    super(why);
  }
}

/** Makes every edit, in order, or throws `EditsRefused` for the first that can't be */
export async function applyBmEdits(
  doc: edits.EditedDocument,
  list: readonly unknown[]
): Promise<BmApplied> {
  const calls = new Calls(doc);
  for (const [at, edit] of list.entries()) {
    const what =
      typeof (edit as { do?: unknown })?.do === 'string'
        ? String((edit as { do: string }).do)
        : '?';
    try {
      if (!edit || typeof edit !== 'object' || Array.isArray(edit))
        fail('mcp.edits.needsObject', { name: `edits[${at}]` });
      await applyOne(calls, edit as Record<string, unknown>, at);
    } catch (error) {
      if (error instanceof EditFailure)
        throw new EditsRefused(at, what, say(error.key as 'mcp.edits.needsNode', error.values));
      if (error instanceof edits.EditRefusal) throw new EditsRefused(at, what, refusalWords(error));
      if (error instanceof ValueProblem) throw new EditsRefused(at, what, error.message);
      throw error;
    }
  }
  const placed = placedIn(doc);
  const { frames } = calls;
  Object.assign(
    calls.applied,
    settle(calls.placing, placed, (sheet, node, rects) => frames.apart(sheet, node, rects))
  );
  frames.settle(id => nodeRects(doc, id));
  calls.applied.framesOver = frames.over(id => nodeRects(doc, id));
  calls.applied.places = placesOf(placed, calls.applied.nodes);
  return calls.applied;
}

/**
 * The nodes of one sheet that `arrange_sheet` or `save_chain` names, as an edit names them; the
 * sheet is the nodes' own, or the one named, or the only one
 */
export function nodesOfSheet(
  doc: edits.EditedDocument,
  given: readonly string[],
  sheet: unknown
): { sheet: string; ids: string[] } {
  const calls = new Calls(doc);
  try {
    const named = sheet === undefined || sheet === '' ? undefined : calls.sheetCalled(sheet);
    const found = given.map(one => calls.nodeCalled(one, named));
    const on = named ?? found[0]?.sheet ?? calls.sheetCalled(undefined);
    const other = found.findIndex(one => one.sheet !== on);
    if (other >= 0)
      fail(named === undefined ? 'mcp.edits.nodesOfTwo' : 'mcp.edits.nodeElsewhere', {
        node: given[other],
        sheet: edits.sheetOf(doc, on).displayName,
      });
    return { sheet: on, ids: found.map(({ id }) => id) };
  } catch (error) {
    if (!(error instanceof EditFailure)) throw error;
    const { key, values } = error;
    throw new ToolRefusal({ key, text: say(key as 'mcp.edits.needsNode', values) });
  }
}

/** What is wrong with a node of an edited sheet: which, and the sentence */
export interface NodeError {
  node: string;
  text: string;
}

/** What an edited sheet's nodes lack now, a sentence each: no value at an input, an unknown op */
export function sheetErrors(doc: edits.EditedDocument): NodeError[] {
  const errors: NodeError[] = [];
  for (const sheet of doc.sheets) {
    if (!doc.touched.has(sheet.id)) continue;
    for (const node of sheet.nodes) {
      const where = nodeWords(doc, { sheet: sheet.id, id: node.id });
      const wrong = (key: 'unknown' | 'bypass' | 'repeat' | 'noInput', port = '') =>
        errors.push({
          node: `${sheet.id}/${node.id}`,
          text: say(`mcp.edits.errors.${key}`, { node: where, port }),
        });
      if (node.kind === 'opaque' || (node.kind === 'op' && !specOf(node.op))) wrong('unknown');
      else if (brokenBypass(node)) wrong('bypass');
      else if (brokenRepeat(node)) wrong('repeat');
      else if (node.kind !== 'reroute' && node.kind !== 'input' && node.kind !== 'input.number') {
        const port = waitsOn(sheet as BmSheet, node.id);
        if (port !== null) wrong('noInput', port);
      }
    }
  }
  return errors;
}

/** How long the edited sheets are run for what fails in them, once the file is written */
const RUN_SECONDS = 10;

/**
 * The errors of a run of the edited sheets, of the document as it was written, each at the node
 * that has it; without a node in `known`. `whole` is false when the time was over first
 */
export async function runErrors(
  doc: edits.EditedDocument,
  open: () => OpenDocument,
  known: readonly NodeError[]
): Promise<{ errors: NodeError[]; whole: boolean }> {
  const seen = new Set(known.map(({ node }) => node));
  const errors: NodeError[] = [];
  let whole = true;
  // The file is written: from here the call is answered, however long a sheet takes
  bineyeHost.setDeadline(RUN_SECONDS, true);
  const opened = open();
  const asked = opened.outputs.filter(({ sheetId }) => doc.touched.has(sheetId));
  for (const answer of (await runAnswers(opened, asked)).values()) {
    if (!wasRun(answer) || !answer.error) continue;
    let { error } = answer;
    while (error.cause) error = error.cause;
    if (error.key === 'cli.output.outOfTime') {
      whole = false;
      continue;
    }
    if (error.key === NO_LIST || DECODE_LACKS.has(error.key)) continue;
    const { nodes } = edits.sheetOf(doc, answer.sheetId);
    const id = nodes.some(n => n.id === error.node) ? String(error.node) : answer.id;
    const node = `${answer.sheetId}/${id}`;
    if (seen.has(node)) continue;
    seen.add(node);
    const where = nodeWords(doc, { sheet: answer.sheetId, id });
    errors.push({
      node,
      text: say('cli.output.at', { node: where, text: error.text ?? error.key }),
    });
  }
  return { errors, whole };
}
