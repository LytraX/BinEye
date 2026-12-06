/**
 * The Check monitor's rows (docs/local/plans/bitsmixer-check-monitor.md, UI.md "The Check
 * monitor"): what a row is, what each type of value offers, why a row can't be checked, and the
 * hidden ops a row becomes in the engine's graph. Pure, so it's tested whole.
 *
 * - **A row is `[what] [is] [against]`:** an input (its letter) or a property of one (size,
 *   length, count, an item, a path), a test, and a value typed or another input. A list's items (or
 *   a path's matches, which are a list) take a quantifier: all, any, none, exactly n.
 * - **Against another input:** never the row's own input. = and ≠ compare text with bytes by the
 *   text's UTF-8 bytes, and a record with a record by value (Equal records: names in any order,
 *   numbers by value).
 * - **The monitor evaluates nothing:** each checkable row is a small chain of hidden ops
 *   (`<check>~row~<row>~<role>`): the *what* (Size, Length, Count, First, Last, Item at, Query's
 *   Values), the test (Compare, Compare text, Equal, Within, Contains text, Contains bytes,
 *   Matches regex, Is number, Is valid UTF-8, the kinds of a path's matches), the quantifier (All,
 *   Any, Not, Filter and Count against n). Its last op's bool goes to the summary
 *   (`math.logic.checks`, `<check>~sum`), whose *passed* and *failures* are the node's outputs.
 * - **A row that can't be checked** (an input not wired or without a value, a property or a test
 *   its type doesn't have, an *against* of another type, nothing typed) has no hidden ops; the
 *   summary counts it as not passed (`notChecked`). A row whose ops fail (a path that finds a value
 *   of another type, an upstream error) arrives at the summary absent, and counts as not passed too.
 */
import { itemOf, isList } from '../list-types';
import type { BmNode, BmWire, BmParam } from '../client/types';
import type { PortRef } from '../../../format/words';
import type { BmSheet, CheckMonitorNode } from './sheet';

/** The most rows a Check monitor has (each is a few hidden ops) */
export const MAX_ROWS = 64;
/** A row's shape (DOCUMENT.md: `checkVersion`); new tests can come with a new version */
export const CHECK_VERSION = 1;
/** The outputs */
export const CHECK_PASSED = 'passed';
export const CHECK_FAILURES = 'failures';
/** The internal op that sums the rows up */
export const SUMMARY_OP = 'math.logic.checks';

export type CheckItemType = 'text' | 'number' | 'bool' | 'bytes';

/** What a row checks of its input */
export type CheckProp =
  | 'value'
  | 'size'
  | 'length'
  | 'count'
  | 'first'
  | 'last'
  | 'item'
  | 'items'
  | 'path'
  | 'matches';

export type CheckTest =
  | 'eq'
  | 'ne'
  | 'lt'
  | 'le'
  | 'gt'
  | 'ge'
  | 'within'
  | 'contains'
  | 'starts'
  | 'ends'
  | 'matches'
  | 'isNumber'
  | 'empty'
  | 'exists'
  | 'missing'
  | 'ofType'
  | 'utf8';

export type CheckQuant = 'all' | 'any' | 'none' | 'exactly';

/** An input, or a property of one */
export interface CheckOperand {
  /** The input's letter */
  input: string;
  prop: CheckProp;
  /** `item`: its index (negative from the end, as Item at's) */
  index?: number;
  /** `path`, `matches`: the expression (JSONPath, XPath or CSS by the record's format; '' the root) */
  path?: string;
  /** `path`: the matches' item type (Query's Values) */
  itemType?: CheckItemType;
}

export type CheckAgainst =
  /** A value typed in the row: a number by the reader, text as typed, bytes as hex or text, a bool */
  | { kind: 'typed'; text: string; form?: 'hex' | 'text'; bool?: boolean }
  /** Another input, or a property of one */
  | { kind: 'input'; operand: CheckOperand };

/** The number reader's parameters (Text to number's), for a typed number and *is number* */
export interface CheckReader {
  mark?: 'dot' | 'comma';
  group?: 'none' | 'comma' | 'dot' | 'space' | 'apostrophe' | 'underscore';
  as?: 'automatic' | 'integer' | 'floating';
}

export interface CheckRow {
  /** `r1`, `r2`, ... never reused in the node */
  id: string;
  /** A label on its own line above the row's chips (never in their place) */
  name?: string;
  /** Kept, greyed, not counted */
  disabled?: boolean;
  what: CheckOperand;
  test: CheckTest;
  against?: CheckAgainst;
  /** A list's items (or a path's matches): all by default */
  quant?: CheckQuant;
  /** `exactly`'s n */
  n?: number;
  /**
   * Text's =, ≠, <, ≤, >, ≥, contains, starts with, ends with and matches regex: Unicode's simple
   * case folding. Bytes' =, ≠, contains, starts with, ends with: A–Z and a–z only
   */
  ignoreCase?: boolean;
  /** matches regex */
  multiLine?: boolean;
  dotAll?: boolean;
  /** A typed number, and *is number* */
  reader?: CheckReader;
  /** ≈ within: the tolerance, as the reader reads it */
  tolerance?: string;
}

/** Why a row isn't checked: an i18n key under `tools.bitsmixer.nodes.check.why` and its values */
export interface NotChecked {
  key: string;
  values: Record<string, string>;
}

// ---- types ---------------------------------------------------------------------------------------

/** The type a value of `type` is when it's a property `prop` of it, or null when it has none */
export function propType(inType: string, op: CheckOperand): string | null {
  const item = itemOf(inType);
  switch (op.prop) {
    case 'value':
      return inType;
    case 'size':
      return inType === 'bytes' || inType === 'text' ? 'number' : null;
    case 'length':
      return inType === 'text' ? 'number' : null;
    case 'count':
    case 'first':
    case 'last':
    case 'item':
    case 'items':
      if (!item) return null;
      return op.prop === 'count' ? 'number' : op.prop === 'items' ? inType : item;
    case 'path':
      return inType === 'record' ? `list<${op.itemType ?? 'text'}>` : null;
    case 'matches':
      return inType === 'record' ? 'number' : null;
  }
}

/** The properties a type offers, in the picker's order */
export function propsOf(inType: string): CheckProp[] {
  if (isList(inType)) return ['items', 'count', 'first', 'last', 'item', 'value'];
  switch (inType) {
    case 'bytes':
      return ['value', 'size'];
    case 'text':
      return ['value', 'length', 'size'];
    case 'record':
      return ['path', 'matches', 'value'];
    default:
      return ['value'];
  }
}

/** The tests one value of a type offers (an item's, for a list's items), in the picker's order */
export function testsOf(type: string, op?: CheckOperand): CheckTest[] {
  if (op?.prop === 'path') {
    const per = testsOf(op.itemType ?? 'text');
    return ['exists', 'missing', 'ofType', ...per];
  }
  // A list's items: each item's tests (a quantifier decides)
  if (op?.prop === 'items') return testsOf(itemOf(type) ?? type);
  if (isList(type)) return ['empty'];
  switch (type) {
    case 'bytes':
      return ['eq', 'ne', 'contains', 'starts', 'ends', 'empty', 'utf8'];
    case 'text':
      return [
        'eq',
        'ne',
        'lt',
        'le',
        'gt',
        'ge',
        'contains',
        'starts',
        'ends',
        'matches',
        'isNumber',
        'empty',
      ];
    case 'number':
      return ['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'within'];
    case 'bool':
    case 'record':
      return ['eq', 'ne'];
    default:
      return [];
  }
}

/** Whether a property gives a list whose items the test runs on (and a quantifier decides) */
export function quantified(op: CheckOperand, test: CheckTest): boolean {
  if (op.prop === 'items') return true;
  return op.prop === 'path' && test !== 'exists' && test !== 'missing';
}

/** The type the test sees: an item's for a list's items or a path's matches */
export function subjectType(type: string, op: CheckOperand, test: CheckTest): string {
  if (quantified(op, test)) return itemOf(type) ?? type;
  return type;
}

/** Whether a test compares with something (typed, or another input) */
/**
 * Which Ignore case a row's test has: `unicode` (text: simple case folding),
 * `ascii` (bytes: A–Z and a–z only), or null. Matches regex has its own flags beside its pattern
 */
export function caseFold(test: CheckTest, subject: string | undefined): 'unicode' | 'ascii' | null {
  if (subject === 'text')
    return ['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'contains', 'starts', 'ends'].includes(test)
      ? 'unicode'
      : null;
  if (subject === 'bytes')
    return ['eq', 'ne', 'contains', 'starts', 'ends'].includes(test) ? 'ascii' : null;
  return null;
}

export function needsAgainst(test: CheckTest): boolean {
  return !['isNumber', 'empty', 'exists', 'missing', 'utf8'].includes(test);
}

/** Whether a test can compare with another input (the rest take a typed value only) */
export function takesInput(test: CheckTest): boolean {
  return ['eq', 'ne', 'lt', 'le', 'gt', 'ge', 'within'].includes(test);
}

/**
 * Whether a test compares `subject` with an input of `other`: the same type, or text with bytes
 * for = and ≠ (the text's UTF-8 bytes against the bytes)
 */
export function comparable(test: CheckTest, subject: string, other: string): boolean {
  if (subject === other) return true;
  return (test === 'eq' || test === 'ne') && asUtf8(subject, other);
}

/** Whether a row compares text with bytes, so by the text's UTF-8 bytes */
export function asUtf8(subject: string | undefined, other: string | undefined): boolean {
  return (
    subject !== undefined &&
    other !== undefined &&
    subject !== other &&
    ['text', 'bytes'].includes(subject) &&
    ['text', 'bytes'].includes(other)
  );
}

/** The type an input against gives (its property's), or undefined when it isn't one or unwired */
export function againstType(
  row: CheckRow,
  typeOf: (letter: string) => string | undefined
): string | undefined {
  const a = row.against;
  if (a?.kind !== 'input') return undefined;
  const type = typeOf(a.operand.input);
  if (type === undefined) return undefined;
  if (a.operand.prop === 'path') return a.operand.itemType ?? 'text';
  return propType(type, a.operand) ?? undefined;
}

// ---- letters -------------------------------------------------------------------------------------

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** The letters the rows use (what, and an input against) */
export function lettersUsed(rows: readonly CheckRow[]): Set<string> {
  const used = new Set<string>();
  for (const r of rows) {
    used.add(r.what.input);
    if (r.against?.kind === 'input') used.add(r.against.operand.input);
  }
  return used;
}

/** The next free letter: the empty port at the end (null past z) */
export function nextLetter(inputs: readonly string[]): string | null {
  for (const c of LETTERS) if (!inputs.includes(c)) return c;
  return null;
}

/**
 * The inputs a Check monitor keeps (design section 5): every letter that's wired or that
 * a row uses, in the order they came. A wire removed keeps its letter while a row uses it
 */
export function tidyInputs(node: CheckMonitorNode, edges: BmSheet['edges']): string[] {
  const wired = new Set(edges.filter(e => e.to.node === node.id).map(e => e.to.port));
  const used = lettersUsed(node.rows);
  const kept = node.inputs.filter(l => wired.has(l) || used.has(l));
  for (const l of LETTERS) if (wired.has(l) && !kept.includes(l)) kept.push(l);
  return kept;
}

// ---- values typed in a row -----------------------------------------------------------------------

/** An unsigned integer as a number value's hex (the narrowest width: ENGINE.md "The number value") */
export function uintValueHex(n: number): string {
  let width = 8;
  while (width < 64 && n >= 2 ** width) width *= 2;
  const bytes: string[] = [];
  let v = BigInt(n);
  for (let k = 0; k < width / 8; k++) {
    bytes.push(
      Number(v & 0xffn)
        .toString(16)
        .padStart(2, '0')
    );
    v >>= 8n;
  }
  const w = width.toString(16).padStart(4, '0');
  return `0000${w.slice(2)}${w.slice(0, 2)}${bytes.join('')}`;
}

/**
 * A typed bytes value as hex: hex digits with spaces, commas and `0x` allowed (`89 50 4E 47`,
 * `0x89504E47`); null when it isn't hex. As text: its UTF-8 bytes
 */
export function typedBytesHex(text: string, form: 'hex' | 'text'): string | null {
  if (form === 'text') {
    return [...new TextEncoder().encode(text)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  const digits = text.replace(/0x/gi, '').replace(/[\s,]/g, '');
  if (!/^([0-9a-fA-F]{2})*$/.test(digits)) return null;
  return digits.toLowerCase();
}

// ---- why a row isn't checked ---------------------------------------------------------------------

/** What the rows need to know of the sheet: each letter's wire's type, and whether it has a value */
export interface CheckInputs {
  /** The type the letter's wire carries, or undefined when it isn't wired */
  type(letter: string): string | undefined;
  /** The wire's source has no value (no file chosen, a missing input upstream) */
  noValue(letter: string): boolean;
}

function operandWhy(op: CheckOperand, inputs: CheckInputs, right = false): NotChecked | string {
  const type = inputs.type(op.input);
  if (type === undefined) return { key: 'notWired', values: { input: op.input } };
  if (inputs.noValue(op.input)) return { key: 'noValue', values: { input: op.input } };
  const t = propType(type, op);
  if (t === null) return { key: 'noProp', values: { input: op.input, type, prop: op.prop } };
  // A path compared with (`b ≈ within 0.005 of a $.total`): its first match, one value
  if (right && op.prop === 'path') return op.itemType ?? 'text';
  return t;
}

/** A list's first and last items as the items at 0 and -1, the names they are read by */
function canonical(op: CheckOperand): CheckOperand {
  if (op.prop === 'first') return { input: op.input, prop: 'item', index: 0 };
  if (op.prop === 'last') return { input: op.input, prop: 'item', index: -1 };
  return op;
}

/**
 * Two operands read the same value: one input's same property (and the same item, or path), a
 * list's first being its item 0 and its last its item -1. A row comparing one with itself always
 * gives the same answer, so it isn't checked
 */
export function sameOperand(x: CheckOperand, y: CheckOperand): boolean {
  const a = canonical(x);
  const b = canonical(y);
  if (a.input !== b.input || a.prop !== b.prop) return false;
  if (a.prop === 'item') return (a.index ?? 0) === (b.index ?? 0);
  if (a.prop === 'path' || a.prop === 'matches') return (a.path ?? '') === (b.path ?? '');
  return true;
}

/** Why a row can't be checked, or null when it can */
export function whyNotChecked(row: CheckRow, inputs: CheckInputs): NotChecked | null {
  const left = operandWhy(row.what, inputs);
  if (typeof left !== 'string') return left;
  const subject = subjectType(left, row.what, row.test);
  if (!testsOf(left, row.what).includes(row.test))
    return { key: 'noTest', values: { input: row.what.input, type: subject, test: row.test } };
  if (row.quant === 'exactly' && (row.n === undefined || !Number.isInteger(row.n) || row.n < 0))
    return { key: 'noCount', values: {} };
  if (!needsAgainst(row.test)) return null;
  const a = row.against;
  // A record compares with another record only, never a typed value
  if (subject === 'record' && a?.kind !== 'input') return { key: 'recordAgainst', values: {} };
  if (!a) return { key: 'noAgainst', values: {} };
  if (a.kind === 'input') {
    if (!takesInput(row.test)) return { key: 'typedOnly', values: { test: row.test } };
    if (sameOperand(row.what, a.operand))
      return { key: 'sameOperand', values: { input: row.what.input } };
    const right = operandWhy(a.operand, inputs, true);
    if (typeof right !== 'string') return right;
    if (!comparable(row.test, subject, right)) {
      return {
        key: 'types',
        values: { input: row.what.input, type: subject, other: a.operand.input, otherType: right },
      };
    }
    return null;
  }
  // Typed
  if (subject === 'bool') return a.bool === undefined ? { key: 'noAgainst', values: {} } : null;
  if (
    row.test === 'ofType' ||
    row.test === 'matches' ||
    ['contains', 'starts', 'ends'].includes(row.test)
  ) {
    if (a.text === '') return { key: 'noAgainst', values: {} };
  }
  if (subject === 'number' && row.test !== 'ofType' && a.text.trim() === '')
    return { key: 'noAgainst', values: {} };
  if (
    subject === 'bytes' &&
    row.test !== 'ofType' &&
    typedBytesHex(a.text, a.form ?? 'hex') === null
  )
    return { key: 'notHex', values: { text: a.text } };
  if (subject === 'bytes' && ['contains', 'starts', 'ends'].includes(row.test) && a.text === '')
    return { key: 'noAgainst', values: {} };
  return null;
}

// ---- the hidden graph ----------------------------------------------------------------------------

/** The engine's id of a row's hidden op of a role */
export function rowNodeId(check: string, row: string, role: string): string {
  return `${check}~row~${row}~${role}`;
}

/** The engine's id of a Check monitor's summary */
export function summaryId(check: string): string {
  return `${check}~sum`;
}

/** A row's path Query (`<check>~row~<row>~q`): its field's drafts and completion are keyed by it */
export function isCheckQuery(id: string): boolean {
  return /~row~[^~]+~q$/.test(id);
}

/** Every hidden id a row may have, for keeping their results while the row is there */
export const ROW_ROLES = [
  'L',
  'R',
  'T',
  'F',
  'q',
  'rq',
  'rv',
  'x',
  's',
  'z',
  'k',
  'a',
  'f',
  'c',
  'n',
];

/** The hidden ops whose values the monitor reads (their strips are asked): the rest have none */
export function isCheckStripNode(id: string): boolean {
  return /~row~[^~]+~(L|R|T|F|x|q|rq)$/.test(id) || /~sum$/.test(id);
}

/** The engine nodes of one row, by what the monitor reads of them */
export interface RowEnds {
  /** The row's result: a bool, its last op's, on `finalPort` */
  final: string;
  finalPort: string;
  /** The left value: a node and its port (a list for a list's items or a path's matches) */
  left: { node: string; port: string };
  /** The right value, when it's an input's or a typed value read by the reader */
  right?: { node: string; port: string };
  /** The test's bools, one an item, when the row is quantified */
  test?: string;
  /** Equal's Same for, for = and ≠ on bytes and text */
  same?: string;
  /** The row's path's Query (its matches and count), for highlighting and the count */
  query?: string;
}

export interface CheckGraph {
  nodes: Record<string, BmNode>;
  wires: BmWire[];
  /** The checked rows, in the summary's order */
  rows: Map<string, RowEnds>;
  /** The rows that aren't checked, with why (disabled ones aren't counted at all) */
  notChecked: Map<string, NotChecked>;
}

/** What the glue gives the builder: a letter's source in the engine (`node.port`), and versions */
export interface CheckGlue {
  /** The engine end of the wire into a letter, or null */
  endOf(letter: string): string | null;
  versionOf(op: string): number | undefined;
}

const ZERO_HEX = '0000080000';

/**
 * The hidden graph of a Check monitor's rows: each checkable row's chain and the summary. Rows
 * that aren't checked add nothing but their count
 */
export function checkGraph(
  node: CheckMonitorNode,
  inputs: CheckInputs,
  glue: CheckGlue
): CheckGraph {
  const nodes: Record<string, BmNode> = {};
  const wires: BmWire[] = [];
  const rows = new Map<string, RowEnds>();
  const notChecked = new Map<string, NotChecked>();
  const op = (id: string, opId: string, params: Record<string, BmParam> = {}) => {
    const v = glue.versionOf(opId);
    nodes[id] = { type: 'op', op: opId, ...(v !== undefined ? { opVersion: v } : {}), params };
  };
  const wire = (from: string, to: string) => wires.push({ from, to });

  for (const row of node.rows) {
    if (row.disabled) continue;
    const why = whyNotChecked(row, inputs);
    const leftSrc = glue.endOf(row.what.input);
    if (why || !leftSrc) {
      notChecked.set(row.id, why ?? { key: 'noValue', values: { input: row.what.input } });
      continue;
    }
    const id = (role: string) => rowNodeId(node.id, row.id, role);
    const inType = inputs.type(row.what.input) as string;
    const leftType = propType(inType, row.what) as string;
    const subject = subjectType(leftType, row.what, row.test);
    const ends: Partial<RowEnds> = {};

    // An operand's value: the source itself, or a measure of it (L on the left, R on the right)
    const operand = (o: CheckOperand, src: string, prefix: '' | 'r'): string => {
      const measure = (opId: string, params: Record<string, BmParam> = {}) => {
        const at = id(prefix ? 'R' : 'L');
        op(at, opId, params);
        wire(src, `${at}.in`);
        return `${at}.out`;
      };
      switch (o.prop) {
        case 'value':
        case 'items':
          return src;
        case 'size':
          return measure('bytes.measure.size');
        case 'length':
          return measure('text.measure.length');
        case 'count':
          return measure('list.shape.count');
        case 'first':
          return measure('list.shape.first');
        case 'last':
          return measure('list.shape.last');
        case 'item':
          return measure('list.shape.item-at', { index: o.index ?? 0 });
        case 'path':
        case 'matches': {
          const q = prefix ? id('rq') : id('q');
          op(q, 'record.path.query', {
            expression: o.path ?? '',
            itemType: o.itemType ?? 'text',
          });
          wire(src, `${q}.in`);
          if (!prefix) ends.query = q;
          if (o.prop === 'matches') return `${q}.count`;
          if (!prefix) return `${q}.values`;
          // A path compared with: its first match (First of the Values)
          op(id('R'), 'list.shape.first');
          wire(`${q}.values`, `${id('R')}.in`);
          return `${id('R')}.out`;
        }
      }
    };

    let left = operand(row.what, leftSrc, '');
    // A path's own tests: its match count against 0, its matches' kinds
    if (row.test === 'exists' || row.test === 'missing') {
      left = `${id('q')}.count`;
    }
    const [leftNode, leftPort] = left.split('.');
    ends.left = { node: leftNode, port: leftPort };

    // The right value
    let right: string | null = null;
    const a = row.against;
    if (needsAgainst(row.test) && a?.kind === 'input') {
      const src = glue.endOf(a.operand.input);
      if (!src) {
        notChecked.set(row.id, { key: 'notWired', values: { input: a.operand.input } });
        // Take back what this row added
        for (const k of Object.keys(nodes)) if (k.startsWith(id(''))) delete nodes[k];
        for (let i = wires.length - 1; i >= 0; i--)
          if (wires[i].to.startsWith(id(''))) wires.splice(i, 1);
        continue;
      }
      right = operand(a.operand, src, 'r');
      const [n, p] = right.split('.');
      ends.right = { node: n, port: p };
    } else if (needsAgainst(row.test) && a?.kind === 'typed' && takesInput(row.test)) {
      if (subject === 'number') {
        nodes[id('rv')] = { type: 'input', value: { text: a.text.trim(), valueType: 'text' } };
        op(id('R'), 'bridge.text.to-number', {
          mark: row.reader?.mark ?? 'dot',
          group: row.reader?.group ?? 'none',
          as: row.reader?.as ?? 'automatic',
        });
        wire(`${id('rv')}.out`, `${id('R')}.in`);
        right = `${id('R')}.out`;
        ends.right = { node: id('R'), port: 'out' };
      } else if (subject === 'text') {
        nodes[id('rv')] = { type: 'input', value: { text: a.text, valueType: 'text' } };
        right = `${id('rv')}.out`;
        ends.right = { node: id('rv'), port: 'out' };
      } else if (subject === 'bytes') {
        nodes[id('rv')] = {
          type: 'input',
          value: { hex: typedBytesHex(a.text, a.form ?? 'hex') ?? '' },
        };
        right = `${id('rv')}.out`;
        ends.right = { node: id('rv'), port: 'out' };
      }
    }

    // The test
    const T = id('T');
    const utf8 = asUtf8(
      subject,
      againstType(row, l => inputs.type(l))
    );
    let out: string;
    const not = (from: string, role: string) => {
      op(id(role), 'math.logic.not');
      wire(from, `${id(role)}.a`);
      return `${id(role)}.out`;
    };
    const zeroCompare = (from: string, operation: 'eq' | 'gt') => {
      nodes[id('z')] = { type: 'input', value: { hex: ZERO_HEX, valueType: 'number' } };
      op(T, 'math.compare.compare', { operation });
      wire(from, `${T}.a`);
      wire(`${id('z')}.out`, `${T}.b`);
      return `${T}.out`;
    };
    switch (row.test) {
      case 'exists':
        out = zeroCompare(left, 'gt');
        break;
      case 'missing':
        out = zeroCompare(left, 'eq');
        break;
      case 'empty': {
        // A list's count, or a value's size, against 0
        const m = id('s');
        op(m, isList(subject) ? 'list.shape.count' : 'bytes.measure.size');
        wire(left, `${m}.in`);
        out = zeroCompare(`${m}.out`, 'eq');
        break;
      }
      case 'ofType': {
        op(id('k'), 'record.path.kinds');
        wire(`${id('q')}.out`, `${id('k')}.in`);
        nodes[id('rv')] = {
          type: 'input',
          value: { text: a?.kind === 'typed' ? a.text : '', valueType: 'text' },
        };
        op(T, 'text.compare.compare', { operation: 'eq' });
        wire(`${id('k')}.out`, `${T}.a`);
        wire(`${id('rv')}.out`, `${T}.b`);
        out = `${T}.out`;
        break;
      }
      case 'utf8':
        op(T, 'text.test.utf8');
        wire(left, `${T}.in`);
        out = `${T}.out`;
        break;
      case 'isNumber':
        op(T, 'bridge.number.is', {
          mark: row.reader?.mark ?? 'dot',
          group: row.reader?.group ?? 'none',
          as: row.reader?.as ?? 'automatic',
        });
        wire(left, `${T}.in`);
        out = `${T}.out`;
        break;
      case 'matches':
        op(T, 'text.regex.test', {
          pattern: a?.kind === 'typed' ? a.text : '',
          ignoreCase: !!row.ignoreCase,
          multiLine: !!row.multiLine,
          dotAll: !!row.dotAll,
        });
        wire(left, `${T}.in`);
        out = `${T}.out`;
        break;
      case 'contains':
      case 'starts':
      case 'ends': {
        const where =
          row.test === 'contains' ? 'anywhere' : row.test === 'starts' ? 'start' : 'end';
        const typed = a?.kind === 'typed' ? a : null;
        if (subject === 'text') {
          op(T, 'text.test.contains', {
            find: typed?.text ?? '',
            where,
            ...(row.ignoreCase ? { ignoreCase: true } : {}),
          });
        } else {
          op(T, 'bytes.test.contains', {
            pattern: { hex: typedBytesHex(typed?.text ?? '', typed?.form ?? 'hex') ?? '' },
            where,
            ...(row.ignoreCase ? { ignoreCase: true } : {}),
          });
        }
        wire(left, `${T}.in`);
        out = `${T}.out`;
        break;
      }
      case 'within':
        op(T, 'math.compare.within', { tolerance: row.tolerance?.trim() || '0' });
        wire(left, `${T}.a`);
        wire(right as string, `${T}.b`);
        out = `${T}.out`;
        break;
      default: {
        // = ≠ < ≤ > ≥
        const test = row.test;
        if (subject === 'bool') {
          if (a?.kind === 'input' && right) {
            op(T, 'math.logic.two', { operation: 'xor' });
            wire(left, `${T}.a`);
            wire(right, `${T}.b`);
            out = test === 'ne' ? `${T}.out` : not(`${T}.out`, 'x');
          } else {
            // A typed true or false: the value through the row's own op (its Not, or the Not
            // of its Not), so the row's result is a strip the monitor reads whatever port the
            // value comes from (a hidden op's second output among them)
            const wanted = a?.kind === 'typed' ? (a.bool ?? true) === (test === 'eq') : true;
            out = wanted ? not(not(left, 'x'), 'T') : not(left, 'T');
          }
        } else if (subject === 'record') {
          // Two records by value
          op(T, 'record.test.equal');
          wire(left, `${T}.a`);
          wire(right as string, `${T}.b`);
          out = test === 'eq' ? `${T}.out` : not(`${T}.out`, 'x');
        } else if (subject === 'number') {
          op(T, 'math.compare.compare', { operation: test });
          wire(left, `${T}.a`);
          wire(right as string, `${T}.b`);
          out = `${T}.out`;
        } else if (subject === 'text' && row.ignoreCase && !utf8) {
          // Text without case: Compare text folds both, = and ≠ included (no Same for: a fold
          // can change a character's bytes, so there's no one byte where they differ)
          op(T, 'text.compare.compare', { operation: test, ignoreCase: true });
          wire(left, `${T}.a`);
          wire(right as string, `${T}.b`);
          out = `${T}.out`;
        } else if (test === 'eq' || test === 'ne') {
          // Bytes and text: Equal, window by window; its Same for says where they differ. Bytes'
          // Ignore ASCII case folds A–Z there
          // Text against bytes: the text's UTF-8 bytes, so Ignore case is ASCII's there too
          op(
            T,
            'bytes.test.equal',
            row.ignoreCase && (subject === 'bytes' || utf8) ? { ignoreCase: true } : {}
          );
          wire(left, `${T}.a`);
          wire(right as string, `${T}.b`);
          ends.same = T;
          out = test === 'eq' ? `${T}.out` : not(`${T}.out`, 'x');
        } else {
          op(T, 'text.compare.compare', { operation: test });
          wire(left, `${T}.a`);
          wire(right as string, `${T}.b`);
          out = `${T}.out`;
        }
      }
    }

    // The quantifier: a list of bools decided by all, any, none or exactly n
    if (quantified(row.what, row.test)) {
      ends.test = out.split('.')[0];
      const quant = row.quant ?? 'all';
      if (quant === 'all' || quant === 'any') {
        op(id('F'), 'list.reduce.bools', { by: quant });
        wire(out, `${id('F')}.in`);
        out = `${id('F')}.out`;
      } else if (quant === 'none') {
        op(id('a'), 'list.reduce.bools', { by: 'any' });
        wire(out, `${id('a')}.in`);
        op(id('F'), 'math.logic.not');
        wire(`${id('a')}.out`, `${id('F')}.a`);
        out = `${id('F')}.out`;
      } else {
        op(id('f'), 'list.choose.filter', { which: 'matching' });
        wire(out, `${id('f')}.in`);
        wire(out, `${id('f')}.keep`);
        op(id('c'), 'list.shape.count');
        wire(`${id('f')}.out`, `${id('c')}.in`);
        nodes[id('n')] = {
          type: 'input',
          value: { hex: uintValueHex(Math.max(0, Math.floor(row.n ?? 0))), valueType: 'number' },
        };
        op(id('F'), 'math.compare.compare', { operation: 'eq' });
        wire(`${id('c')}.out`, `${id('F')}.a`);
        wire(`${id('n')}.out`, `${id('F')}.b`);
        out = `${id('F')}.out`;
      }
    }
    const [final, finalPort] = out.split('.');
    rows.set(row.id, {
      ...(ends as Omit<RowEnds, 'final' | 'finalPort'>),
      final,
      finalPort,
    } as RowEnds);
  }

  // The summary: the checked rows in order, and how many aren't checked
  const sum = summaryId(node.id);
  op(sum, SUMMARY_OP, { rows: rows.size, notChecked: notChecked.size });
  let k = 0;
  for (const e of rows.values())
    wires.push({ from: `${e.final}.${e.finalPort}`, to: `${sum}.row${++k}` });
  return { nodes, wires, rows, notChecked };
}

/** The engine end of a Check monitor's output (`passed`, `failures`): the summary's */
export function checkOutputEnd(check: string, port: string): PortRef {
  return { node: summaryId(check), port };
}
