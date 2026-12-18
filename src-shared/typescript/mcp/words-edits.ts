/**
 * `edit_document`'s edits of a Words document: its sheets, a number sheet's value and width, and a
 * calculator sheet's nodes and wires, made by the app's own functions on the document's data and
 * the canvas's rule for a wire. All of them or none, as a BitsMixer document's
 */
import { nanoid } from 'nanoid';
import {
  isKnownNode,
  type CalculatorSheetV2,
  type NumberSheetV2,
  type Resolution,
  type SheetV2,
} from '../format/words';
import { say } from '../headless/texts';
import { createNumberSheet } from '../format/words';
import * as sheets from '../tools/words/edit/sheets';
import { setNumberResolution, setNumberValue } from '../tools/words/edit/number-sheet';
import type { CalculatorNode } from '../tools/words/domain/nodes';
import { sameName } from '../utils/names';
import { NODE_MODELS } from '@/words/features/calculator/node-types/models';
import { getNodeConnectionDefinitions } from '@/words/features/calculator/helpers/connection-helpers';
import * as calculator from '@/words/stores/document/calculator-sheet';
import { droppedWire } from '@/words/features/calculator/helpers/wire-rules';
import { EditsRefused, strayField } from './bitsmixer-edits';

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
  connect: ['sheet', 'from', 'to'],
  disconnect: ['sheet', 'to'],
};

export const WORDS_EDITS = Object.keys(WORDS_FIELDS);

/** The widths a number sheet may have */
const WIDTHS: readonly number[] = [8, 16, 32, 64, 128, 256, 512, 1024];

class Refused extends Error {
  constructor(
    readonly key: string,
    readonly values: Record<string, unknown> = {}
  ) {
    super(key);
  }
}

const fail = (key: string, values: Record<string, unknown> = {}): never => {
  throw new Refused(key, values);
};

const text = (value: unknown, name: string): string =>
  typeof value === 'string' ? value : fail('mcp.edits.needsText', { name });

const number = (value: unknown, name: string): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : fail('mcp.edits.needsNumber', { name });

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

export interface WordsApplied {
  data: sheets.DocumentData;
  reply: { sheets?: Record<string, string>; nodes?: Record<string, string> };
}

class Calls {
  readonly tempSheets = new Map<string, string>();
  readonly temp = new Map<string, { sheet: string; id: string }>();
  readonly reply: WordsApplied['reply'] = {};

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
    const found = temp
      ? nodes.filter(n => n.id === temp.id)
      : nodes.filter(
          n => n.id === given || (isKnownNode(n) && n.name !== undefined && sameName(n.name, given))
        );
    if (found.length === 1) return found[0];
    return fail(found.length ? 'mcp.edits.twoNodes' : 'mcp.edits.noNode', { given });
  }

  set(sheet: SheetV2): void {
    this.data = sheets.addSheet(this.data, sheet);
  }
}

/** A port of a calculator node: `NODE.PORT`, or the node alone for its only port on that side */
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
    if (!(error instanceof Refused) || dot < 0) throw error;
    node = calls.nodeCalled(sheet, raw.slice(0, dot));
    port = raw.slice(dot + 1);
  }
  const ports = getNodeConnectionDefinitions(node).filter(p =>
    side === 'out' ? p.type === 'transmitter' : p.type === 'receiver'
  );
  const chosen = port !== undefined ? ports.find(p => p.id === port) : ports[0];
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
      const type = edit.type === 'calculator' ? 'calculator' : 'number';
      const id = nanoid();
      const name =
        typeof edit.name === 'string' && edit.name.trim()
          ? edit.name.trim()
          : sheets.nextSheetName(calls.data, type);
      calls.set(
        type === 'number' ? createNumberSheet(id, name) : sheets.createCalculatorSheet(id, name)
      );
      const as = typeof edit.as === 'string' && edit.as ? edit.as : `${at}`;
      calls.tempSheets.set(as, id);
      calls.reply.sheets = { ...calls.reply.sheets, [as]: id };
      return;
    }
    case 'rename_sheet': {
      const sheet = calls.sheetCalled(edit.sheet);
      const name = text(edit.name, 'name').trim();
      if (!name) fail('mcp.edits.refusals.sheetName');
      calls.data = sheets.renameSheet(calls.data, sheet.id, name);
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
      calls.set(setNumberValue(sheet, integerOf(edit.value)));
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
      const model = (NODE_MODELS as Record<string, { create(...args: unknown[]): CalculatorNode }>)[
        kind
      ];
      if (!model)
        return fail('mcp.edits.words.noKind', {
          type: kind,
          kinds: Object.keys(NODE_MODELS).join(', '),
        });
      const place =
        edit.at && typeof edit.at === 'object'
          ? {
              x: number((edit.at as { x?: unknown }).x, 'at.x'),
              y: number((edit.at as { y?: unknown }).y, 'at.y'),
            }
          : { x: 0, y: 0 };
      if (!(edit.at && typeof edit.at === 'object')) {
        const right = Math.max(0, ...(sheet.nodes as CalculatorNode[]).map(n => n.x + 240));
        place.x = sheet.nodes.length ? right + 40 : 0;
      }
      const link =
        kind === 'number' && edit.link !== undefined
          ? calls.sheetCalled(edit.link, 'number').id
          : null;
      const options =
        kind === 'number'
          ? { refId: link }
          : kind === 'operation'
            ? { operation: text(edit.operation, 'operation') }
            : {};
      let node: CalculatorNode;
      try {
        node = model.create(place, options);
      } catch {
        return fail('mcp.edits.words.noKind', {
          type: kind,
          kinds: Object.keys(NODE_MODELS).join(', '),
        });
      }
      calls.set(calculator.addNode(sheet, node as never));
      const as = typeof edit.as === 'string' && edit.as ? edit.as : `${at}`;
      calls.temp.set(as, { sheet: sheet.id, id: node.id });
      calls.reply.nodes = { ...calls.reply.nodes, [as]: `${sheet.id}/${node.id}` };
      if (typeof edit.name === 'string')
        calls.set(
          calculator.setNodeName(
            calls.calculatorOf(sheet.id),
            node.id,
            edit.name.trim() || undefined
          )
        );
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
      return;
    }
    case 'name_node': {
      const sheet = calls.calculatorOf(edit.sheet);
      const node = calls.nodeCalled(sheet, edit.node);
      const name = text(edit.name, 'name').trim();
      calls.set(calculator.setNodeName(sheet, node.id, name || undefined));
      return;
    }
    case 'set_value': {
      const sheet = calls.calculatorOf(edit.sheet);
      const node = calls.nodeCalled(sheet, edit.node);
      if (!isKnownNode(node) || node.type !== 'number' || node.refId !== null)
        fail('mcp.edits.words.notNumberNode', { node: String(edit.node) });
      calls.set(calculator.setNumberNodeValue(sheet, node.id, { int: integerOf(edit.value) }));
      return;
    }
    case 'connect': {
      const sheet = calls.calculatorOf(edit.sheet);
      const from = portOf(calls, sheet, edit.from, 'out');
      const to = portOf(calls, sheet, edit.to, 'in');
      const sender = droppedWire(sheet.nodes as CalculatorNode[], sheet.edges, from, to, null);
      if (!sender) fail('mcp.edits.words.wire', { from: String(edit.from), to: String(edit.to) });
      calls.set(calculator.connect(sheet, sender as typeof from, to));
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

/** Makes every edit, in order, or throws `EditsRefused` for the first that can't be */
export function applyWordsEdits(data: sheets.DocumentData, list: readonly unknown[]): WordsApplied {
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
      if (error instanceof Refused)
        throw new EditsRefused(at, what, say(error.key as 'mcp.edits.needsNode', error.values));
      throw error;
    }
  });
  return { data: calls.data, reply: calls.reply };
}
