/**
 * What a row of the Tree view says, as plain text: its name and its value, read from the record's
 * bytes, and the ranges of bytes they need.
 */
import type { useTranslation } from 'react-i18next';
import {
  dateKind,
  FLAG,
  FORMAT,
  HTML_STYLE,
  isMarkup,
  keyRange,
  keyTextOf,
  numberJsonOf,
  sourceText,
  STYLE,
  textOf,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { xmlItemText } from '@shared/tools/bitsmixer/record/xml-text';
import { htmlKeyText } from '@shared/tools/bitsmixer/record/html-text';
import {
  FIELD_STYLE,
  fieldBitCount,
  fieldBitShift,
  FIELD_TYPE,
  fieldInteger,
  fieldIntegerWords,
  fieldNonFiniteText,
  fieldType,
  fieldWidth,
  isIntegerField,
  type FieldTable,
} from '@shared/tools/bitsmixer/record/fields-text';
import type { RecordView } from '../use-record';
// For the cascade's order alone: the engine reads rows as text, so this file loads before the nodes'
// components, which keeps the tree's rules before theirs in the built CSS
import '../tree-view.module.scss';

/** The bytes a row reads of a name, and of a value's start */
export const KEY_READ = 256;
export const VALUE_READ = 120;

/** A YAML item's style; 0 for the other formats, whose style bits mean other things */
export const yamlStyle = (item: RecordItem) => (item.format === FORMAT.yaml ? item.style : 0);
/** The bytes before a YAML value a row reads for its tag and anchor (`!tag &name value`) */
const PROPS_READ = 96;

/** A string drawn on one line: a line break, a tab, a carriage return visibly, others a dot */
export function oneLine(s: string): string {
  let text = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    text += c >= 0x20 ? ch : (({ 10: '⏎', 9: '→', 13: '␍' } as Record<number, string>)[c] ?? '·');
  }
  return text;
}

/** Where a value's bytes start, a YAML alias's own (`*name`) for an alias */
function valueStart(item: RecordItem): number {
  return item.alias ? item.alias.offset : item.offset;
}

/**
 * A YAML value's tag and anchor, read back from the bytes before it: the record flags
 * them; the words are the ones written just before the value (`!tag &name value`, either order).
 * Null where they can't be read so (a comment between): the row shows a chip without its text
 */
export function propsOf(
  item: RecordItem,
  record: { bytes(offset: number, n: number): Uint8Array | undefined }
): { tag: string | null; anchor: string | null } | null {
  if ((yamlStyle(item) & (STYLE.tagged | STYLE.anchored)) === 0) return null;
  const start = valueStart(item);
  const from = Math.max(0, start - PROPS_READ);
  const b = record.bytes(from, start - from);
  const out = { tag: null as string | null, anchor: null as string | null };
  if (!b) return out;
  const before = new TextDecoder().decode(b);
  let i = before.length;
  for (let k = 0; k < 2; k++) {
    while (i > 0 && /\s/.test(before[i - 1])) i--;
    const end = i;
    while (i > 0 && !/\s/.test(before[i - 1])) i--;
    const word = before.slice(i, end);
    if (word.startsWith('!') && !out.tag) out.tag = word;
    else if (word.startsWith('&') && !out.anchor) out.anchor = word;
    else break;
  }
  return out;
}

export function treeContainerText(
  item: RecordItem,
  t: ReturnType<typeof useTranslation>['t']
): string {
  return item.kind === 'object'
    ? `{ ${t('tools.bitsmixer.nodes.tree.members', { count: item.count })} }`
    : `[ ${t('tools.bitsmixer.nodes.tree.itemsCount', { count: item.count })} ]`;
}

/**
 * What a row shows of a scalar: its text, cut to the bytes read. `tables`: a Fields record's enum
 * and flags tables, once read
 */
export function previewOf(
  item: RecordItem,
  bytes: Uint8Array | undefined,
  tables?: readonly FieldTable[] | null
): string | null {
  if (item.format === FORMAT.fields) return fieldPreviewOf(item, bytes, tables);
  switch (item.kind) {
    case 'null':
    case 'true':
    case 'false':
      return item.kind;
    case 'number':
      return bytes ? new TextDecoder().decode(bytes) + (item.length > VALUE_READ ? '…' : '') : null;
    case 'string': {
      if (!bytes) return null;
      const whole = item.length <= VALUE_READ;
      const text = oneLine(textOf(item, bytes, whole));
      // A TOML date-time is drawn as one: its text, no quotes (a P-list's date and data too);
      // cut short, it ends with an ellipsis as a cut string does
      if (dateKind(item)) return whole ? text : text + '…';
      return `"${text}${whole ? '"' : '…'}`;
    }
    default:
      return null;
  }
}

/**
 * A Fields record's scalar (Read PQ key's, Read format's): an integer as `6592 (0x19c0)`, through
 * its enum or flags when it has one (`0x8 (deflate)`, `0x22 (a | b)`); a float's value; text in
 * quotes, plain bytes in hex, each cut to the bytes read
 */
function fieldPreviewOf(
  item: RecordItem,
  bytes: Uint8Array | undefined,
  tables?: readonly FieldTable[] | null
): string | null {
  if (!bytes) return null;
  const whole = item.length <= VALUE_READ;
  const type = fieldType(item.style);
  if (item.kind === 'number' && isIntegerField(type)) {
    // A table not read yet: its value's hex alone, its names when they're here
    const table = !item.table ? null : tables ? (tables[item.table - 1] ?? null) : undefined;
    return fieldIntegerWords(fieldInteger(item.style, bytes), fieldWidth(type), table);
  }
  if (item.kind === 'number')
    return numberJsonOf(item, bytes) ?? fieldNonFiniteText(item.style, bytes);
  if (item.kind !== 'string') return item.kind;
  const text = textOf(item, bytes, whole);
  if (fieldType(item.style) === FIELD_TYPE.bytes) return whole ? text : text + '…';
  return `"${oneLine(text)}${whole ? '"' : '…'}`;
}

/**
 * A Fields record's row: where its bytes are in the input, `0x1a0 · 1,152 B`; a bit field's bits
 * of them too, counted from the lowest of their integer, `0x1a4 · 2 B · bits 4–15`
 */
export function fieldRangeText(item: RecordItem): string {
  const range = `0x${item.offset.toString(16)} · ${item.length.toLocaleString('en-US')} B`;
  if (!(item.style & FIELD_STYLE.bits)) return range;
  const shift = fieldBitShift(item.style);
  const count = fieldBitCount(item.style);
  return count === 1 ? `${range} · bit ${shift}` : `${range} · bits ${shift}–${shift + count - 1}`;
}

/** An XML row's words: what it shows of its node, read from its first bytes */
export function xmlPreviewOf(item: RecordItem, bytes: Uint8Array | undefined): string | null {
  if (!bytes) return null;
  const whole = item.length <= VALUE_READ;
  const raw = sourceText(item, bytes);
  const cut = whole ? '' : '…';
  switch (item.kind) {
    case 'element': {
      // Its start tag, on one line (its white space as one space)
      const end = raw.indexOf('>');
      return (end >= 0 ? raw.slice(0, end + 1) : raw + '…').replace(/\s+/g, ' ');
    }
    case 'attribute':
      return `"${oneLine(textOf(item, bytes, whole))}${whole ? '"' : '…'}`;
    case 'text':
    case 'cdata': {
      const t = oneLine(textOf(item, bytes, whole));
      // Quoted where white space at an end would be lost
      return /^\s|\s$/.test(textOf(item, bytes, whole)) || t === ''
        ? `"${t}${whole ? '"' : '…'}`
        : t + cut;
    }
    case 'comment':
    case 'pi':
    case 'doctype':
      return oneLine(raw) + cut;
    default:
      return previewOf(item, bytes);
  }
}

/**
 * A leaf element's text, shown beside its tag (`<version> 1.4.2`): what's between its start tag and
 * its end tag, when that's text only (no child element, comment or CDATA) and its bytes are read;
 * null otherwise
 */
export function xmlLeafText(item: RecordItem, bytes: Uint8Array | undefined): string | null {
  if (!bytes || item.kind !== 'element' || item.count - item.attrs !== 1) return null;
  const raw = sourceText(item, bytes);
  const start = raw.indexOf('>');
  if (start < 0 || raw[start - 1] === '/') return null;
  const rest = raw.slice(start + 1);
  const lt = rest.indexOf('<');
  const whole = lt >= 0 && rest.startsWith('</', lt);
  if (lt >= 0 && !whole) return null;
  const inner = lt >= 0 ? rest.slice(0, lt) : rest;
  const text = xmlItemText('text', 0, inner.includes('&') || inner.includes('\r') ? 4 : 0, inner);
  return oneLine(text.trim()) + (whole ? '' : '…');
}

/**
 * An HTML element's text beside its tag: its only child's, when that's a text where the
 * element's bytes are (a text the parser moved elsewhere, foster-parented out of a table, isn't
 * the element's); null until that child is read
 */
export function htmlChildText(item: RecordItem, record: RecordView): string | null {
  if (item.kind !== 'element' || item.count - item.attrs !== 1) return null;
  const child = record.item(item.first + item.attrs);
  if (!child || child.kind !== 'text' || child.style & HTML_STYLE.moved) return null;
  const n = Math.min(child.length, VALUE_READ);
  const b = record.bytes(child.offset, n);
  if (!b) return null;
  return oneLine(textOf(child, b, n === child.length).trim()) + (n < child.length ? '…' : '');
}

/** The byte ranges a row needs: its name, a scalar's start, an alias's name, a tag's words */
export function rangesOf(item: RecordItem): { offset: number; length: number }[] {
  const out: { offset: number; length: number }[] = [];
  const key = keyRange(item);
  if (key) out.push({ offset: key.offset, length: Math.min(key.length, KEY_READ) });
  if (isMarkup(item.format) && item.kind !== 'document' && (item.flags & FLAG.synthetic) === 0) {
    out.push({ offset: item.offset, length: Math.min(item.length, VALUE_READ) });
    return out;
  }
  if (item.kind === 'string' || item.kind === 'number') {
    out.push({ offset: item.offset, length: Math.min(item.length, VALUE_READ) });
  }
  if (item.alias)
    out.push({ offset: item.alias.offset, length: Math.min(item.alias.length, KEY_READ) });
  if (yamlStyle(item) & (STYLE.tagged | STYLE.anchored)) {
    const start = valueStart(item);
    out.push({ offset: Math.max(0, start - PROPS_READ), length: Math.min(start, PROPS_READ) });
  }
  return out;
}

/** A member's name from its bytes (cut at KEY_READ), read by its format and style */
export function keyOf(item: RecordItem, record: Pick<RecordView, 'bytes'>): string | null {
  // HTML's implied element: its name has no bytes
  if (item.format === FORMAT.html && item.kind === 'element' && item.style & HTML_STYLE.implied) {
    return htmlKeyText('element', item.style, '');
  }
  const key = keyRange(item);
  if (!key) return null;
  const n = Math.min(key.length, KEY_READ);
  const b = record.bytes(key.offset, n);
  if (!b) return null;
  return keyTextOf(item, b, n === key.length) + (n < key.length ? '…' : '');
}
