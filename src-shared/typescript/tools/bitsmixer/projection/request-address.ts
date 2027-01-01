/**
 * A request's address and its parameters: one thing, shown twice. The address's text is what counts;
 * the table reads it, and a row that is changed rewrites only its own piece, so a pasted address
 * stays as it was everywhere else. A parameter that is switched off is kept beside the address, with
 * its place among all of them.
 *
 * Rows and the pieces between `?`, `&` and `#` are one to one, also where a piece is empty: `?` alone
 * is one row with nothing in it, and an address without a `?` has none.
 */
import { requestSlots } from './request-slots';

/** A parameter switched off: its piece as the address had it, and its place among all of them */
export interface ParkedParameter {
  at: number;
  text: string;
}

export interface Parameter {
  name: string;
  value: string;
  off: boolean;
  /** As the address has it, or had it */
  text: string;
}

export interface AddressParts {
  address: string;
  parked: readonly ParkedParameter[];
}

interface Split {
  before: string;
  /** Null without a `?` */
  query: string | null;
  after: string;
}

function split(address: string): Split {
  const hash = address.indexOf('#');
  const end = hash < 0 ? address.length : hash;
  const mark = address.slice(0, end).indexOf('?');
  return {
    before: address.slice(0, mark < 0 ? end : mark),
    query: mark < 0 ? null : address.slice(mark + 1, end),
    after: address.slice(end),
  };
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** What a piece says; an escape that isn't one of a text stays as it's written */
export function readPart(text: string): string {
  return text.replace(/\+/g, ' ').replace(/(?:%[0-9A-Fa-f]{2})+/g, run => {
    const bytes = Uint8Array.from(run.slice(1).split('%'), pair => parseInt(pair, 16));
    try {
      return utf8.decode(bytes);
    } catch {
      return run;
    }
  });
}

// An address keeps these as they are in a parameter, and they read better so
const AS_IT_IS = /%(?:3A|2F|40|2C)/g;

/** Half a surrogate pair has no UTF-8, and encodeURIComponent throws on it */
const whole = (text: string) =>
  Array.from(text, c => (c >= '\uD800' && c <= '\uDFFF' && c.length === 1 ? '\uFFFD' : c)).join('');

const encoded = (text: string) =>
  encodeURIComponent(whole(text)).replace(AS_IT_IS, decodeURIComponent);

/** A text as a parameter's name or value is written; its `{{name}}` stay as they are */
export function writePart(text: string): string {
  let out = '';
  let at = 0;
  for (const slot of requestSlots(text)) {
    out += encoded(text.slice(at, slot.start)) + text.slice(slot.start, slot.end);
    at = slot.end;
  }
  return out + encoded(text.slice(at));
}

function parameter(text: string, off: boolean): Parameter {
  const mark = text.indexOf('=');
  return {
    name: readPart(mark < 0 ? text : text.slice(0, mark)),
    value: mark < 0 ? '' : readPart(text.slice(mark + 1)),
    off,
    text,
  };
}

/** The table's rows, those switched off at their places */
export function parametersOf({ address, parked }: AddressParts): Parameter[] {
  const { query } = split(address);
  const on = query === null ? [] : query.split('&');
  const waiting = [...parked].sort((a, b) => a.at - b.at);
  const rows: Parameter[] = [];
  const next = on.values();
  for (let piece = next.next(); ; ) {
    if (waiting.length && (piece.done || waiting[0].at <= rows.length)) {
      const [{ text }] = waiting.splice(0, 1);
      rows.push(parameter(text, true));
    } else if (piece.done) return rows;
    else {
      rows.push(parameter(piece.value, false));
      piece = next.next();
    }
  }
}

type Row = Pick<Parameter, 'text' | 'off'>;

function withRows({ address }: AddressParts, rows: readonly Row[]): AddressParts {
  const { before, after } = split(address);
  const on = rows.filter(row => !row.off).map(row => row.text);
  return {
    address: before + (on.length ? `?${on.join('&')}` : '') + after,
    parked: rows.flatMap(({ text, off }, at) => (off ? [{ at, text }] : [])),
  };
}

/** A change of one row; `at` past the last one adds it */
export type RowEdit =
  | { action: 'set'; at: number; name?: string; value?: string }
  | { action: 'turn'; at: number; off: boolean }
  | { action: 'remove'; at: number }
  | { action: 'duplicate'; at: number }
  /** To a place among the rows without it */
  | { action: 'move'; at: number; to: number };

/** The rows of any of a request's tables with one change; `set` writes a row */
export function editedRows<R>(
  rows: readonly R[],
  edit: RowEdit,
  set: (row: R | undefined, change: { name?: string; value?: string; off?: boolean }) => R
): R[] {
  const { at } = edit;
  const without = rows.filter((_, k) => k !== at);
  const put = (into: readonly R[], k: number, row: R) => [
    ...into.slice(0, k),
    row,
    ...into.slice(k),
  ];
  switch (edit.action) {
    case 'set':
      return put(without, at, set(rows[at], { name: edit.name, value: edit.value }));
    case 'turn':
      return put(without, at, set(rows[at], { off: edit.off }));
    case 'remove':
      return without;
    case 'duplicate':
      return put(rows, at + 1, rows[at]);
    case 'move':
      return put(without, edit.to, rows[at]);
  }
}

function setParameter(
  row: Row | undefined,
  { name, value, off }: { name?: string; value?: string; off?: boolean }
): Row {
  const { text, off: wasOff } = row ?? { text: '', off: false };
  const mark = text.indexOf('=');
  const before = parameter(text, false);
  const nameText =
    name === undefined || name === before.name
      ? text.slice(0, mark < 0 ? undefined : mark)
      : writePart(name);
  const keepsValue = value === undefined || value === before.value;
  const valueText = keepsValue ? (mark < 0 ? '' : text.slice(mark)) : `=${writePart(value)}`;
  return { text: nameText + valueText, off: off ?? wasOff };
}

/** One row of the table changed, and the address with it */
export function editParameters(parts: AddressParts, edit: RowEdit): AddressParts {
  return withRows(parts, editedRows<Row>(parametersOf(parts), edit, setParameter));
}
