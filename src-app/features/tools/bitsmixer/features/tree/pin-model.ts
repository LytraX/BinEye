/**
 * The Tree monitor's pins (UI.md, "Pins"): what a pin's row says, from its hidden op's strip (the
 * engine's `record.path.<type>`), and the path a click writes. Pure.
 *
 * The states (no pin is ever removed by itself; its wires stay in every state):
 * - value: the path finds one item of the pin's type; the port gives it;
 * - notFound ("not in this data"): the path finds nothing;
 * - noData: no input, or the parse failed (an error from upstream, or not a record);
 * - wrongKind: the item doesn't fit the pin's type (a number too wide, past binary64);
 * - several: a filter finds more than one, and the pin doesn't take the first;
 * - covered: what the path finds is made with a secret;
 * - pending: the engine hasn't answered yet.
 */
import { numberShown, numberValueShown } from '@shared/tools/bitsmixer/value-text';
import {
  FORMAT,
  friendlyPath,
  isContainer,
  type ItemKind,
  type PathStep,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import type { StripResult } from '@/bitsmixer/stores/engine-store';
import type { PinType } from '@shared/tools/bitsmixer/projection/sheet';
import { FIELD_TYPE, fieldType } from '@shared/tools/bitsmixer/record/fields-text';

export type PinState =
  | 'value'
  | 'notFound'
  | 'noData'
  | 'wrongKind'
  | 'several'
  | 'syntax'
  | 'cancelled'
  | 'covered'
  | 'pending';

export interface PinStatus {
  state: PinState;
  /** The engine's error, for its words */
  error?: { key: string; values: Record<string, string>; node?: string };
  /** Words of the page's own, in place of an engine error's (a list pin's path that isn't an
   * index) */
  text?: string;
}

/** A list pin's path for the item at `index` */
export function listIndexPath(index: number): string {
  return `[${index}]`;
}

/** A pin's state from its hidden op's strip; `hasInput`: the monitor has a record wired in */
export function pinStatus(
  result: { error?: BmErrorInfo } | null | undefined,
  hasInput: boolean,
  pinNode: string,
  cancelled = false
): PinStatus {
  if (!hasInput) return { state: 'noData' };
  if (cancelled) return { state: 'cancelled' };
  if (!result) return { state: 'pending' };
  const e = result.error;
  if (!e) return { state: 'value' };
  if (errorKind(e.key) === 'covered') return { state: 'covered' };
  // An error of another node (the parse failed upstream) is no data
  if (e.node && e.node !== pinNode) return { state: 'noData', error: e };
  const name = e.key.slice(e.key.lastIndexOf('.') + 1);
  // A list pin's index past the list's end (Item at's error): not in this data
  if (name === 'notFound' || name === 'outOfRange') return { state: 'notFound', error: e };
  if (name === 'severalMatches') return { state: 'several', error: e };
  if (name === 'notRecord' || e.key.startsWith('engine.')) return { state: 'noData', error: e };
  if (name.startsWith('path')) return { state: 'syntax', error: e };
  // XPath's: its own words; a type it can't give is a wrong kind
  if (name.startsWith('xpath') && name !== 'xpathWrongKind') return { state: 'syntax', error: e };
  // CSS's: a Query's selector on HTML
  if (name.startsWith('css')) return { state: 'syntax', error: e };
  return { state: 'wrongKind', error: e };
}

/** The type a pin starts with, from its item's kind */
export function typeOfKind(kind: ItemKind): PinType {
  switch (kind) {
    case 'string':
      return 'text';
    case 'number':
      return 'number';
    case 'true':
    case 'false':
      return 'bool';
    case 'object':
    case 'array':
      return 'record';
    default:
      // null fits no type but its own bytes
      return 'bytes';
  }
}

/**
 * The type a pin starts with, from its item: its kind's, but a Fields record's by its field (UI.md,
 * "Pins"): an integer a number of its width and sign, text as text, plain bytes as a slice of the
 * input, a struct a record, an array a list of its items' type (`first`: its first item, when read)
 */
export function typeOfItem(item: RecordItem, first?: RecordItem): PinType {
  if (item.format !== FORMAT.fields) return typeOfKind(item.kind);
  const leaf = (it: RecordItem): 'number' | 'text' | 'bytes' =>
    it.kind === 'number'
      ? 'number'
      : it.kind === 'string' && fieldType(it.style) !== FIELD_TYPE.bytes
        ? 'text'
        : 'bytes';
  if (item.kind === 'array') return first ? `list<${leaf(first)}>` : 'list<bytes>';
  if (item.kind === 'object') return 'record';
  return leaf(item);
}

/**
 * A number value's text (ENGINE.md, "The number value"), as every place shows one
 * (`utils/value-text.ts`): an integer's digits, a binary64 as Words writes it; null for a kind this
 * BinEye doesn't know (2, the reserved decimal) or bytes that aren't one
 */
export function numberText(b: Uint8Array): string | null {
  return numberValueShown(b);
}

/** A number value's kind, for its chip: `uint8`, `int32`, `binary64` */
export function numberWidth(b: Uint8Array): string | null {
  const n = numberShown(b);
  return n && 'kind' in n ? n.kind : null;
}

const utf8 = new TextDecoder();

/**
 * A bytes pin's start: as text when it reads as text (UTF-8, no control character but white
 * space; a character cut at the end is fine), as JSON's raw bytes do; else in hex (a key's part)
 */
function bytesPreview(head: Uint8Array): string {
  try {
    // A decoder of its own: `stream` lets a character cut at the end wait, and keeps no state here
    const t = new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true });
    // eslint-disable-next-line no-control-regex
    if (!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) return t.replace(/\s+/g, ' ');
  } catch {
    // not UTF-8: hex below
  }
  return [...head].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** What a pin's row shows of its value: the strip's head, as its type reads */
export function pinPreview(type: PinType, result: StripResult | undefined): string {
  if (!result || result.error) return '';
  const head = result.head;
  switch (type) {
    case 'text': {
      const t = utf8.decode(head.subarray(0, 64)).replace(/\n/g, '⏎').replace(/\t/g, '→');
      return `"${t}${result.size !== null && result.size > 64 ? '…' : '"'}`;
    }
    case 'number':
      return numberText(head) ?? '';
    case 'bool':
      return head[0] === 1 ? 'true' : head[0] === 0 ? 'false' : '';
    // A record starts with its input: JSON's text, or a binary format's bytes (a Fields record)
    case 'record':
    case 'bytes':
      return bytesPreview(head.subarray(0, 48)) + ((result.size ?? 0) > 48 ? '…' : '');
    default:
      // A list: its row reads the list's trailer (pin-row's PinListPreview)
      return '';
  }
}

/** The names a key match looks for first: an id, then a name (UI.md, "Pins: arrays") */
const KEY_NAMES = [
  'id',
  '_id',
  'ID',
  'Id',
  'uuid',
  'guid',
  'key',
  'code',
  'slug',
  'name',
  'title',
  'username',
  'login',
  'email',
];

/** Whether a member's name can be a key (one of KEY_NAMES, or ending in Id or _id) */
export function keyRank(name: string): number {
  const i = KEY_NAMES.indexOf(name);
  if (i >= 0) return i;
  if (/(Id|_id|ID)$/.test(name)) return KEY_NAMES.length;
  return -1;
}

/** RFC 9535 2.5.1.1: a name a filter's query can write with a dot */
const SHORTHAND = /^[A-Za-z_\u0080-퟿-\u{10FFFF}][A-Za-z0-9_\u0080-퟿-\u{10FFFF}]*$/u;

/** A filter that finds an array's item by a member: `[?@.id==42]`, `[?@['a b']=="x"]` */
export function keyFilter(name: string, rawValue: string): string {
  const q = SHORTHAND.test(name) ? `@.${name}` : `@[${JSON.stringify(name)}]`;
  return `[?${q}==${rawValue}]`;
}

/**
 * The paths a click on a row can make: by position always; by key when the last array step's item
 * is an object with a key member (`key`: its name and raw value as written)
 */
export function pinPaths(
  steps: readonly PathStep[],
  key: { at: number; name: string; raw: string } | null
): { position: string; byKey: string | null } {
  const position = friendlyPath(steps);
  if (!key) return { position, byKey: null };
  const before = friendlyPath(steps.slice(0, key.at));
  const after = friendlyPath(steps.slice(key.at + 1)).slice(1);
  return { position, byKey: before + keyFilter(key.name, key.raw) + after };
}

/** A pin's first name: its last name, or `<parent>[k]` for an array's item */
export function pinName(steps: readonly PathStep[]): string {
  const last = steps[steps.length - 1];
  if (!last) return '$';
  if ('name' in last) return last.name;
  const prev = steps[steps.length - 2];
  return `${prev && 'name' in prev ? prev.name : ''}[${last.index}]`;
}

/** The step of the last array on a path, and that array's item there */
export function lastArrayStep(steps: readonly PathStep[]): number {
  for (let i = steps.length - 1; i >= 0; i--) if ('index' in steps[i]) return i;
  return -1;
}

export function isScalarKey(it: RecordItem): boolean {
  return !isContainer(it) && (it.kind === 'string' || it.kind === 'number');
}
