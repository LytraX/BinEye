/**
 * `edit_document`'s edits of a BitsMixer document: each as the agent gives it, its nodes and sheets
 * found by their names, ids or the names it gave them earlier in the call (`as`), made by the
 * canvas's rules (tools/bitsmixer/edit/document-edits.ts). All of them or none: the first that is
 * refused stops the call, and says which it was and why
 */
import type { PortRef } from '../domain/edges';
import type { BmParam } from '../tools/bitsmixer/client/types';
import * as edits from '../tools/bitsmixer/edit/document-edits';
import { placeNear } from '../tools/bitsmixer/edit/arrange';
import { brokenBypass } from '../tools/bitsmixer/edit/bypass';
import { brokenRepeat } from '../tools/bitsmixer/edit/repeat';
import type { NewNode } from '../tools/bitsmixer/edit/new-node';
import { dropHintText } from '../tools/bitsmixer/edit/wire-words';
import {
  converterOf,
  firstOutputPort,
  missingInputIn,
  portsOf,
} from '../tools/bitsmixer/edit/wires';
import { opTitle, specOf } from '../tools/bitsmixer/ops';
import { givenName } from '../tools/bitsmixer/projection/node-names';
import type { CheckRow } from '../tools/bitsmixer/projection/check';
import type { BmSheet, BmUiNode, RepeatMode } from '../tools/bitsmixer/projection/sheet';
import { hexToBytes } from '../utils/hex';
import { sameName } from '../utils/names';
import { say } from '../headless/texts';
import { CheckRowSchema } from '../format/bitsmixer/schema';
import { issueText } from '../format/bitsmixer/chains';

/** The kinds of node an edit adds by `type`, besides an op's id */
const KINDS: Record<string, NewNode> = {
  input: { kind: 'input' },
  'input.hex': { kind: 'input', mode: 'hex' },
  'input.number': { kind: 'input.number' },
  'input.list': { kind: 'input.list' },
  file: { kind: 'file' },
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

const NODE = ['node', 'sheet'];
const REPEAT_FIELDS = ['until', 'max', 'maxSize', 'pass', 'text', 'rule'] as const;

/** Each edit and the fields it takes besides `do`: another is refused, not passed over */
const BM_FIELDS: Readonly<Record<string, readonly string[]>> = {
  add_node: ['type', 'sheet', 'as', 'name', 'params', 'at'],
  remove_node: NODE,
  move_node: [...NODE, 'x', 'y'],
  name_node: [...NODE, 'name'],
  set_param: [...NODE, 'param', 'value'],
  set_value: [...NODE, 'text', 'hex', 'number'],
  connect: ['sheet', 'from', 'to'],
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

/** Why one edit can't be made: its sentence, said to the agent with the edit's place */
export class EditFailure extends Error {
  constructor(
    readonly key: string,
    readonly values: Record<string, unknown> = {}
  ) {
    super(key);
  }
}

export const fail = (key: string, values: Record<string, unknown> = {}): never => {
  throw new EditFailure(key, values);
};

/** What a call's edits did: the ids of what they added, and the converters wires went through */
export interface BmApplied {
  nodes: Record<string, string>;
  sheets: Record<string, string>;
  rules: Record<string, string>;
  converters: { edit: number; wire: string; converter: string }[];
}

interface Found {
  sheet: string;
  id: string;
}

/** The call's names and what it added, as its edits go */
class Calls {
  readonly temp = new Map<string, Found>();
  readonly tempSheets = new Map<string, string>();
  /** The nodes added without a place: they go beside what they're wired to, once all are made */
  readonly unplaced: Found[] = [];
  readonly applied: BmApplied = { nodes: {}, sheets: {}, rules: {}, converters: [] };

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

export const text = (value: unknown, name: string): string =>
  typeof value === 'string' ? value : fail('mcp.edits.needsText', { name });

export const number = (value: unknown, name: string): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : fail('mcp.edits.needsNumber', { name });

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
  if (!node) return fail('mcp.edits.noType', { type });
  if (node.kind !== 'op' && edit.params !== undefined) fail('mcp.edits.noParams', { type });
  const place =
    edit.at && typeof edit.at === 'object'
      ? {
          x: number((edit.at as { x?: unknown }).x, 'at.x'),
          y: number((edit.at as { y?: unknown }).y, 'at.y'),
        }
      : null;
  const id = edits.addNode(
    doc,
    sheet,
    node as Parameters<typeof edits.addNode>[2],
    place ?? { x: 0, y: 0 }
  );
  const found = { sheet, id };
  if (!place) calls.unplaced.push(found);
  if (typeof edit.as === 'string' && edit.as) {
    if (calls.temp.has(edit.as)) fail('mcp.edits.asTwice', { as: edit.as });
    calls.temp.set(edit.as, found);
    calls.applied.nodes[edit.as] = `${sheet}/${id}`;
  } else calls.applied.nodes[`${at}`] = `${sheet}/${id}`;
  if (node.kind === 'op' && edit.params && typeof edit.params === 'object')
    for (const [param, value] of Object.entries(edit.params as Record<string, BmParam>))
      edits.setParam(doc, sheet, id, param, value);
  if (typeof edit.name === 'string') edits.nameNode(doc, sheet, id, edit.name);
}

/** An Input's value: its text, its bytes as hex, or a Number input's number */
function setValue(calls: Calls, edit: Record<string, unknown>): void {
  const { sheet, id } = calls.nodeCalled(edit.node, edit.sheet);
  if (typeof edit.number === 'string' || typeof edit.number === 'number')
    return edits.setInputValue(calls.doc, sheet, id, { number: String(edit.number) });
  if (typeof edit.hex === 'string') {
    const hex = edit.hex.replace(/\s+/g, '');
    if (!/^([0-9a-fA-F]{2})*$/.test(hex)) fail('mcp.edits.badHex');
    return edits.setInputValue(calls.doc, sheet, id, { bytes: hexToBytes(hex), mode: 'hex' });
  }
  return edits.setInputValue(calls.doc, sheet, id, {
    bytes: new TextEncoder().encode(text(edit.text, 'text')),
    mode: 'text',
  });
}

function connect(calls: Calls, edit: Record<string, unknown>, at: number): void {
  const from = calls.portCalled(edit.from, 'out', edit.sheet);
  const to = calls.portCalled(edit.to, 'in', edit.sheet);
  if (from.sheet !== to.sheet) fail('mcp.edits.twoSheets');
  const fromRef: PortRef = { node: from.id, port: from.port };
  const toRef: PortRef = { node: to.id, port: to.port };
  const converted = edits.connect(calls.doc, from.sheet, fromRef, toRef);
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

function applyOne(calls: Calls, edit: Record<string, unknown>, at: number): void {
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
      // Put where the edit says: not placed again once all are made
      const unplaced = calls.unplaced.findIndex(u => u.sheet === sheet && u.id === id);
      if (unplaced >= 0) calls.unplaced.splice(unplaced, 1);
      return edits.moveNode(doc, sheet, id, number(edit.x, 'x'), number(edit.y, 'y'));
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
      const mode: Partial<RepeatMode> = {};
      for (const field of REPEAT_FIELDS)
        if (edit[field] !== undefined) (mode as Record<string, unknown>)[field] = edit[field];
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
        return fail('mcp.edits.needsObject', { name: 'rule' });
      const checked = CheckRowSchema.safeParse({ id: 'r1', ...rule });
      if (!checked.success)
        return fail('mcp.edits.badRule', { issue: issueText(checked.error.issues) });
      const row = edits.addCheckRow(doc, sheet, id, rule as Omit<CheckRow, 'id'>);
      calls.applied.rules[typeof edit.as === 'string' && edit.as ? edit.as : `${at}`] = row;
      return;
    }
    case 'remove_check_rule': {
      const { sheet, id } = node();
      return edits.removeCheckRow(doc, sheet, id, text(edit.rule, 'rule'));
    }
    case 'add_sheet': {
      const id = edits.addSheet(doc, typeof edit.name === 'string' ? edit.name : undefined);
      const as = typeof edit.as === 'string' && edit.as ? edit.as : `${at}`;
      calls.tempSheets.set(as, id);
      calls.applied.sheets[as] = id;
      return;
    }
    case 'rename_sheet':
      return edits.renameSheet(doc, calls.sheetCalled(edit.sheet), text(edit.name, 'name'));
    case 'remove_sheet':
      return edits.removeSheet(doc, calls.sheetCalled(edit.sheet));
    default:
      return fail('mcp.edits.unknownEdit', { given: String(edit.do), edits: BM_EDITS.join(', ') });
  }
}

/** A refusal of the shared rules, in the words the canvas and the name editor use */
function refusalWords(error: edits.EditRefusal): string {
  if (error.wire) return dropHintText(say as (key: string) => string, error.wire, '');
  if (error.nameRefusal)
    return say(error.nameRefusal.key as 'mcp.edits.needsNode', error.nameRefusal.values);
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
export function applyBmEdits(doc: edits.EditedDocument, list: readonly unknown[]): BmApplied {
  const calls = new Calls(doc);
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
      if (error instanceof edits.EditRefusal) throw new EditsRefused(at, what, refusalWords(error));
      throw error;
    }
  });
  // The nodes added without a place: beside what they're wired to, in the order they were added
  const waiting = new Set(calls.unplaced.map(({ sheet, id }) => `${sheet}/${id}`));
  for (const { sheet, id } of calls.unplaced) {
    waiting.delete(`${sheet}/${id}`);
    const on = doc.sheets.find(s => s.id === sheet);
    const node = on?.nodes.find(n => n.id === id);
    if (!on || !node) continue;
    const others = on.nodes.filter(n => n.id !== id && !waiting.has(`${sheet}/${n.id}`));
    const at = placeNear(node, others, on.edges);
    edits.moveNode(doc, sheet, id, at.x, at.y);
  }
  return calls.applied;
}

/** What an edited sheet's nodes lack now, a sentence each: no value at an input, an unknown op */
export function sheetErrors(doc: edits.EditedDocument): string[] {
  const errors: string[] = [];
  for (const sheet of doc.sheets) {
    if (!doc.touched.has(sheet.id)) continue;
    for (const node of sheet.nodes) {
      const where = nodeWords(doc, { sheet: sheet.id, id: node.id });
      if (node.kind === 'opaque' || (node.kind === 'op' && !specOf(node.op)))
        errors.push(say('mcp.edits.errors.unknown', { node: where }));
      else if (brokenBypass(node)) errors.push(say('mcp.edits.errors.bypass', { node: where }));
      else if (brokenRepeat(node)) errors.push(say('mcp.edits.errors.repeat', { node: where }));
      else if (node.kind !== 'reroute' && node.kind !== 'input' && node.kind !== 'input.number') {
        const port = missingInputIn(sheet as BmSheet, node.id);
        if (port !== null) errors.push(say('mcp.edits.errors.noInput', { node: where, port }));
      }
    }
  }
  return errors;
}
