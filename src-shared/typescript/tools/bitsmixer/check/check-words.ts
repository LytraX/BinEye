/**
 * The Check monitor's words (design section 5): what a row says, and what a failing row
 * found, in our words ("4.95 is not > 5", "starts with 89 50 4E 46, not 89 50 4E 47", "differ at
 * byte 0x1F4: 3A, not 3B"). Pure: the node gives it the values it read from the row's hidden ops.
 */
import {
  againstType,
  asUtf8,
  caseFold,
  needsAgainst,
  propType,
  quantified,
  subjectType,
  type CheckOperand,
  type CheckRow,
  type CheckTest,
} from '@shared/tools/bitsmixer/projection/check';
import { boolShown, numberValueShown } from '../value-text';
import type { Tr } from '../tr';

const K = 'tools.bitsmixer.nodes.check';

/** How many characters of a text, or bytes of a value, the words show */
const TEXT_SHOWN = 40;
const BYTES_SHOWN = 8;

/** Bytes as the words show them: upper-case hex pairs, spaced (`89 50 4E 47`) */
export function hexWords(b: Uint8Array, max = BYTES_SHOWN): string {
  const shown = [...b.slice(0, max)].map(x => x.toString(16).toUpperCase().padStart(2, '0'));
  return shown.join(' ') + (b.byteLength > max ? ' …' : '');
}

/**
 * A text as the words show it: quoted, its line breaks and tabs drawn, cut. A CR has its own glyph
 * (CR LF shows as `␍⏎`, LF as `⏎`), as the Tree view draws it, so two texts that differ only in
 * their line ends don't read the same
 */
export function textWords(s: string, max = TEXT_SHOWN): string {
  const chars = [...s];
  const cut = chars.length > max;
  const shown = chars
    .slice(0, max)
    .join('')
    .replace(/\r/g, '␍')
    .replace(/\n/g, '⏎')
    .replace(/\t/g, '→');
  return `“${shown}${cut ? '…' : ''}”`;
}

/** A value read from the engine (its first bytes and its size when known) */
export interface ReadValue {
  type: string;
  head: Uint8Array;
  size: number | null;
}

/** A value as the words show it, by its type */
export function valueWords(v: ReadValue): string {
  switch (v.type) {
    case 'number':
      return numberValueShown(v.head) ?? '?';
    case 'bool':
      return boolShown(v.head) ?? '?';
    case 'text': {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(v.head);
      // A head cut in a character: drop the partial one
      const clean = v.size !== null && v.head.byteLength < v.size ? text.replace(/�$/, '') : text;
      const shown = textWords(clean);
      return v.size !== null && v.head.byteLength < v.size && !shown.endsWith('…”')
        ? `${shown.slice(0, -1)}…”`
        : shown;
    }
    default:
      return v.head.byteLength === 0 && v.size === 0 ? '—' : hexWords(v.head);
  }
}

/** A test's words in a sentence ("> 5", "contains “x”") */
export function testWords(t: Tr, test: CheckTest): string {
  return t(`${K}.tests.${test}`);
}

/** A test with its value, as a phrase ("is > 5", "contains “x”", "matches ^\d+$") */
export function testPhrase(t: Tr, test: CheckTest, right: string): string {
  const relation = ['eq', 'ne', 'lt', 'le', 'gt', 'ge'].includes(test);
  return `${relation ? `${t(`${K}.words.is`)} ` : ''}${testWords(t, test)} ${right}`.trim();
}

/** What an operand is in a row's words: `a`, `a size`, `a item 3`, `a $.price` */
export function operandWords(t: Tr, op: CheckOperand): string {
  switch (op.prop) {
    case 'value':
    case 'items':
      return op.input;
    case 'path':
      return `${op.input} ${op.path || '$'}`;
    case 'matches':
      return `${op.input} ${op.path || '$'} ${t(`${K}.props.matches`)}`;
    case 'item':
      return `${op.input} ${t(`${K}.props.item`, { n: op.index ?? 0 })}`;
    default:
      return `${op.input} ${t(`${K}.props.${op.prop}`)}`;
  }
}

/** A typed value as the row shows it */
export function typedWords(row: CheckRow, subject: string): string {
  const a = row.against;
  if (!a || a.kind !== 'typed') return '';
  if (subject === 'bool') return a.bool === false ? 'false' : 'true';
  if (subject === 'text' || row.test === 'matches' || row.test === 'ofType') return a.text;
  if (subject === 'bytes') {
    if ((a.form ?? 'hex') === 'text') return textWords(a.text);
    const digits = a.text.replace(/0x/gi, '').replace(/[\s,]/g, '').toUpperCase();
    return (digits.match(/../g) ?? []).join(' ');
  }
  return a.text.trim();
}

/** The facts a failing row's words need, read from its hidden ops */
export interface RowFacts {
  /** A value is made with a secret: only that the row didn't pass is said */
  covered?: true;
  /** The left value (the item that decided, for a list's items) */
  left?: ReadValue;
  right?: ReadValue;
  /** For a list's items: the item that decided (1-based in the words), and the items */
  item?: { index: number; count: number };
  /** For `none`: there was no item; for `exactly`: how many passed */
  passing?: number;
  /** For = and ≠ on bytes and text: Equal's Same for (where they differ) */
  same?: number;
  /** For = and ≠ on text: how many bytes before `same` each side's head starts */
  lead?: number;
  /** For starts with and ends with on bytes: the left's bytes at that edge */
  edge?: Uint8Array;
  /**
   * For starts with and ends with on a value: the compared range in the left's bytes (its start or
   * its end, as long as the right side), which a click highlights
   */
  edgeRange?: { offset: number; length: number };
  /** For is of type: the decisive match's kind */
  kind?: string;
  /** For exists and is missing: the match count */
  matches?: number;
}

/**
 * A failing row's line under it: what was expected and what was found. `subject` is the type the
 * test sees (an item's, for a list's items); `typed` the typed value's words
 */
export function failureWords(t: Tr, row: CheckRow, subject: string, facts: RowFacts): string {
  if (facts.covered) return t('tools.bitsmixer.covered.word');
  const quant = row.quant ?? 'all';
  const left = facts.left ? valueWords(facts.left) : '…';
  const typed = typedWords(row, subject);
  const right = facts.right
    ? valueWords(facts.right)
    : subject === 'text' && row.test !== 'matches' && row.test !== 'ofType'
      ? textWords(typed)
      : typed;
  const one = oneWords(t, row, subject, left, right, facts);
  if (facts.item) {
    const { index, count } = facts.item;
    if (quant === 'any') {
      return t(`${K}.words.noneOf`, {
        count: count.toLocaleString('en-US'),
        test: testPhrase(t, row.test, right),
      });
    }
    if (quant === 'none') {
      return t(`${K}.words.someOf`, {
        n: (index + 1).toLocaleString('en-US'),
        count: count.toLocaleString('en-US'),
        test: testPhrase(t, row.test, right),
      });
    }
    if (quant === 'exactly') {
      return t(`${K}.words.exactly`, {
        found: (facts.passing ?? 0).toLocaleString('en-US'),
        count: count.toLocaleString('en-US'),
        n: (row.n ?? 0).toLocaleString('en-US'),
      });
    }
    return t(`${K}.words.item`, {
      n: (index + 1).toLocaleString('en-US'),
      count: count.toLocaleString('en-US'),
      words: one,
    });
  }
  if (quant === 'any' && row.what.prop === 'items')
    return t(`${K}.words.noneOfEmpty`, { test: testPhrase(t, row.test, right) });
  return one;
}

function oneWords(
  t: Tr,
  row: CheckRow,
  subject: string,
  left: string,
  right: string,
  facts: RowFacts
): string {
  switch (row.test) {
    case 'exists':
      return t(`${K}.words.missingPath`);
    case 'missing':
      return t(`${K}.words.foundPath`, { count: facts.matches ?? 0 });
    case 'empty':
      return t(`${K}.words.notEmpty`, { left });
    case 'utf8':
      return t(`${K}.words.notUtf8`);
    case 'isNumber':
      return t(`${K}.words.notNumber`, { left });
    case 'matches':
      return t(`${K}.words.matchesNot`, { left });
    case 'ofType':
      return t(`${K}.words.ofTypeNot`, {
        left: facts.left ? left : '',
        found: facts.kind ?? '?',
        want: right,
      }).trim();
    case 'within':
      return t(`${K}.words.notWithin`, { left, right, tolerance: row.tolerance?.trim() || '0' });
    case 'starts':
    case 'ends':
      if (subject === 'bytes' && facts.edge) {
        return t(`${K}.words.${row.test === 'starts' ? 'startsNot' : 'endsNot'}`, {
          found: hexWords(facts.edge, 16),
          want: right,
        });
      }
      return t(`${K}.words.${row.test === 'starts' ? 'startsNotText' : 'endsNotText'}`, {
        left,
        right,
      });
    case 'contains':
      return t(`${K}.words.containsNot`, { want: right });
    case 'eq':
      if ((subject === 'bytes' || subject === 'text') && facts.same !== undefined)
        return differWords(t, subject, facts);
      return t(`${K}.words.not`, { left, test: testWords(t, row.test), right });
    default:
      if (subject === 'bool') return t(`${K}.words.bool`, { left: row.what.input, value: left });
      return t(`${K}.words.not`, { left, test: testWords(t, row.test), right });
  }
}

/**
 * UTF-8 bytes read around an offset as text on whole characters: from the start of the character
 * the byte at `at` belongs to (a continuation byte steps back to its lead), and, when the bytes were
 * `cut` short of the value's end, without a character the cut split
 */
export function wholeChars(head: Uint8Array, at: number, cut: boolean): string {
  let from = Math.min(at, head.byteLength);
  while (from > 0 && from < head.byteLength && (head[from] & 0xc0) === 0x80) from--;
  let end = head.byteLength;
  if (cut) {
    let k = end - 1;
    while (k > from && (head[k] & 0xc0) === 0x80) k--;
    const b = head[k];
    const n = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    if (k >= from && k + n > end) end = k;
  }
  return new TextDecoder().decode(head.subarray(from, end));
}

/**
 * Where two values differ (Equal's Same for): `left` and `right` are read from that offset, so the
 * words show what each has there; one that is the start of the other says the sizes
 */
function differWords(t: Tr, subject: string, facts: RowFacts): string {
  const same = facts.same ?? 0;
  const a = facts.left;
  const b = facts.right;
  if (a && b && a.size !== null && b.size !== null && (same >= a.size || same >= b.size)) {
    return t(`${K}.words.shorter`, {
      a: a.size.toLocaleString('en-US'),
      b: b.size.toLocaleString('en-US'),
      same: same.toLocaleString('en-US'),
    });
  }
  const lead = facts.lead ?? 0;
  const at = (v: ReadValue | undefined) => {
    if (!v || v.head.byteLength === 0) return '?';
    if (subject !== 'text') return hexWords(v.head.slice(0, 1));
    const cut = v.size === null || same - lead + v.head.byteLength < v.size;
    return textWords(wholeChars(v.head, lead, cut), 8);
  };
  return t(`${K}.words.differ`, { at: same.toString(16).toUpperCase(), a: at(a), b: at(b) });
}

// ---- a row's words -------------------------------------------------------------------------------

/** What a row's letters are wired to: each one's type */
export interface Typing {
  /** Each letter's wire's type (undefined: not wired) */
  type(letter: string): string | undefined;
}

/** A row's types: its input's, its left value's, and what its test compares */
export function rowTypes(row: CheckRow, typing: Typing) {
  const inType = typing.type(row.what.input);
  const leftType = inType === undefined ? undefined : (propType(inType, row.what) ?? undefined);
  const subject = leftType === undefined ? undefined : subjectType(leftType, row.what, row.test);
  return { inType, leftType, subject };
}

/** A row in words ("A's size > 16"): its line, and its name's hover where it has a name */
export function rowLine(t: Tr, row: CheckRow, typing: Typing): string {
  const { subject } = rowTypes(row, typing);
  const parts = [operandWords(t, row.what)];
  if (quantified(row.what, row.test) && (row.quant ?? 'all') !== 'all')
    parts.push(t(`${K}.quant.${row.quant ?? 'all'}`, { n: row.n ?? 0 }));
  parts.push(t(`${K}.tests.${row.test}`));
  const utf8 = asUtf8(
    subject,
    againstType(row, l => typing.type(l))
  );
  if (needsAgainst(row.test)) {
    const a = row.against;
    if (a?.kind === 'input') parts.push(operandWords(t, a.operand));
    else if (a) parts.push(typedWords(row, subject ?? 'text'));
  }
  // Text against bytes: the text's UTF-8 bytes (and ASCII's case, when ignored)
  if (utf8) parts.push(t(`${K}.typed.asUtf8`));
  const fold = row.ignoreCase ? caseFold(row.test, utf8 ? 'bytes' : subject) : null;
  if (fold)
    parts.push(t(fold === 'ascii' ? `${K}.typed.ignoringAsciiCase` : `${K}.typed.ignoringCase`));
  return parts.filter(Boolean).join(' ');
}
