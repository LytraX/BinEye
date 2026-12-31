/** An engine value as JSON, read through windows: never more of it than what's printed */
import type { BmPieceReply } from '../../tools/bitsmixer/client/types';
import {
  entryOffset,
  itemRange,
  LIST_ENTRY,
  LIST_TRAILER,
  readListTrailer,
  type ListInfo,
  type ListItemType,
} from '../../tools/bitsmixer/list-value';
import { IMAGE_TRAILER, readImageTrailer, type ImageInfo } from '../../tools/bitsmixer/image-value';
import { isList } from '../../tools/bitsmixer/list-types';
import { readNumber } from '../../tools/bitsmixer/number-value';
import { FACTS_TAIL, formatName, recordFactsOf } from '../../tools/bitsmixer/record/record-facts';
import type { FormatDetection } from '../../format/detection/types';
import { bytesToHex } from '../../utils/hex';
import { wholeCharacters } from '../../utils/utf8';
import type { Edge } from '@shared/domain/edges';
import { runError, type EngineError } from '../host';
import {
  jsonFloat,
  jsonInteger,
  JsonText,
  type OutputValue,
  type PictureFacts,
  type RecordSummary,
  type RunError,
} from '../output';
import { CoveredValue, engineWindow, isCoveredKey, type Cover } from './engine-window';

/** The most of a value that is printed */
export const VALUE_MAX = 64 * 1024;

type Port = Edge['from'];

export class ValueError extends Error {
  readonly error: RunError;

  constructor(error: RunError) {
    super(error.key);
    this.error = error;
  }
}

/** A value that never comes: it needs an input that only a page gives */
export class NeedsPage extends Error {}

/** The time of `--max-time` is over: no value comes any more */
export const OUT_OF_TIME: RunError = { key: 'cli.output.outOfTime' };

interface Piece {
  bytes: Uint8Array;
  size: number | null;
  /** What the engine's format detection found in the value */
  formats?: FormatDetection;
}

function piece({ node, port }: Port, offset: number, length: number, cover?: Cover): Piece {
  const { reply: json, bytes } = engineWindow(node, port, offset, length, cover);
  const reply = JSON.parse(json) as Omit<BmPieceReply, 'outcome'> & { outcome?: string };
  if (reply.outcome === 'outOfTime') throw new ValueError(OUT_OF_TIME);
  if (reply.outcome === 'waiting') throw new NeedsPage(`${node} waits for a page`);
  if (isCoveredKey(reply.error?.key)) throw new CoveredValue(reply.covered ?? []);
  if (!reply.ok || reply.outcome !== 'value')
    throw new ValueError(runError(reply.error ?? ({ code: reply.outcome } as EngineError), node));
  const size = reply.size ?? -1;
  return {
    bytes: new Uint8Array(bytes),
    size: size < 0 ? null : size,
    ...(reply.formats ? { formats: reply.formats } : {}),
  };
}

/** A value whose first bytes are here, and whose size is known */
interface OpenValue {
  size: number;
  head: Uint8Array;
  formats?: FormatDetection;
  read(offset: number, length: number): Uint8Array;
}

/**
 * Past any value, and longer than any: the window from there of this length is empty, and answered
 * with the size once the whole value is there. A shorter one an op may answer alone, without
 * knowing the size (Hex encode)
 */
export const PAST_END = Number.MAX_SAFE_INTEGER - 1;

function openValue(port: Port, headSize: number, cover?: Cover): OpenValue {
  const first = piece(port, 0, headSize, cover);
  // A value still being made gives its first bytes before its size, and may yet fail
  const whole = first.size === null ? piece(port, PAST_END, PAST_END, cover) : first;
  const formats = whole.formats ?? first.formats;
  return {
    size: whole.size ?? first.bytes.length,
    head: first.bytes,
    ...(formats ? { formats } : {}),
    read: (offset, length) =>
      offset + length <= first.bytes.length
        ? first.bytes.subarray(offset, offset + length)
        : piece(port, offset, length).bytes,
  };
}

/** Waits for a value to be there whole; throws what stops it. A covered one is there too */
export function settleValue(port: Port): void {
  try {
    openValue(port, 1, { runCovered: true });
  } catch (error) {
    if (!(error instanceof CoveredValue)) throw error;
  }
}

const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/** A list's facts; null for what isn't one */
export function listInfoOf(port: Port): ListInfo | null {
  return listInfo(openValue(port, 1));
}

function listInfo(value: OpenValue): ListInfo | null {
  const { size } = value;
  return readListTrailer(value.read(Math.max(0, size - LIST_TRAILER), LIST_TRAILER), size);
}

/** An op's internal output for its node: a short JSON */
export function factsOf(port: Port): unknown {
  return JSON.parse(decoder.decode(openValue(port, VALUE_MAX).head));
}

function numberFields(
  bytes: Uint8Array
): Pick<OutputValue, 'number' | 'bits' | 'signed' | 'float' | 'hex'> {
  const number = readNumber(bytes);
  if (number?.kind === 'integer')
    return { number: jsonInteger(number.value), bits: number.width, signed: number.signed };
  if (number?.kind === 'float') return { number: jsonFloat(number.value), float: 'binary64' };
  return { hex: bytesToHex(bytes) };
}

/** The part of an item that is printed: all of it, or an image's trailer */
export function printedPart(
  type: ListItemType,
  { offset, length }: { offset: number; length: number }
): { offset: number; length: number } {
  if (type !== 'image' || length < IMAGE_TRAILER) return { offset, length };
  return { offset: offset + length - IMAGE_TRAILER, length: IMAGE_TRAILER };
}

/** An item as JSON, from its `printedPart` */
export function itemValue(type: ListItemType, bytes: Uint8Array): unknown {
  if (type === 'image') {
    const info = readImageTrailer(bytes);
    return info && pictureFacts(info);
  }
  if (type === 'text') return decoder.decode(bytes);
  if (type === 'bool') return bytes[0] === 1;
  if (type === 'bytes') return bytesToHex(bytes);
  const { number, hex } = numberFields(bytes);
  return number ?? hex;
}

function listItems(type: string, value: OpenValue): OutputValue {
  const { size } = value;
  const info = listInfo(value);
  if (!info)
    return {
      type,
      size,
      hex: bytesToHex(value.head),
      ...(size > value.head.length ? { cut: true as const } : {}),
    };
  const items: unknown[] = [];
  let room = VALUE_MAX;
  for (let i = 0; i < info.count; i++) {
    const at = entryOffset(info, i);
    const whole = itemRange(info, i, at === null ? undefined : value.read(at, LIST_ENTRY));
    const range = whole && printedPart(info.item, whole);
    if (!range || range.length > room) break;
    // An empty window is none
    const bytes = range.length ? value.read(range.offset, range.length) : new Uint8Array();
    items.push(itemValue(info.item, bytes));
    room -= range.length + LIST_ENTRY;
  }
  // The list's own item type, as the app's list views read it: a UTF-8 text wired into an input of
  // bytes stays text in the engine, where the sheet's types say bytes
  return {
    type: `list<${info.item}>`,
    size,
    items,
    ...(items.length < info.count ? { cut: true as const } : {}),
  };
}

/** A record's JSON; null where it has none (an XML or HTML tree) */
function recordJson(type: string, port: Port): OutputValue | null {
  let value: OpenValue;
  try {
    value = openValue(port, VALUE_MAX);
  } catch (error) {
    if (error instanceof ValueError) return null;
    throw error;
  }
  const { size, head } = value;
  const text = decoder.decode(head.subarray(0, wholeCharacters(head)));
  return size > head.length
    ? { type, size, text, cut: true }
    : { type, size, record: new JsonText(text) };
}

function pictureFacts({ width, height, format, alpha, leftOut }: ImageInfo): PictureFacts {
  return { width, height, format, alpha, ...(leftOut ? { leftOver: leftOut } : {}) };
}

/** An image's size and pixel format, from its trailer. No `size`: it would count the trailer too */
function imageFacts(type: string, port: Port): OutputValue {
  const value = openValue(port, 1);
  const { size } = value;
  const info =
    size < IMAGE_TRAILER ? null : readImageTrailer(value.read(size - IMAGE_TRAILER, IMAGE_TRAILER));
  if (!info) throw new ValueError({ key: 'engine.errors.ioError', values: {} });
  return { type, picture: pictureFacts(info) };
}

/** What the app's views say of a record they can't show as text */
function recordSummary(value: OpenValue, query: boolean): RecordSummary | undefined {
  const { size } = value;
  const length = Math.min(size, FACTS_TAIL);
  const facts = length ? recordFactsOf(value.read(size - length, length), size, query) : null;
  if (!facts) return undefined;
  const { matches, built, items, format, dialect, text } = facts;
  if (matches !== null) return { matches };
  if (built) return { built, items };
  return { format: formatName(format, dialect), items, textSize: text };
}

/** Where a record is, beside its own port */
export interface RecordSource {
  /** The port that gives its JSON */
  json: Port | null;
  /** It's a query's matches */
  query: boolean;
}

/**
 * The value a port gives; bytes with what the engine's format detection found in them, which no
 * JSON prints
 */
export function readValue(
  type: string,
  port: Port,
  { json, query }: RecordSource
): OutputValue & { formats?: FormatDetection } {
  if (type === 'record') {
    const shown = json && recordJson(type, json);
    if (shown) return shown;
    const value = openValue(port, 1);
    return { type, size: value.size, summary: recordSummary(value, query) };
  }
  if (type === 'image') return imageFacts(type, port);
  const value = openValue(port, VALUE_MAX);
  const { size, head } = value;
  if (isList(type)) return listItems(type, value);
  const cut = size > head.length ? { cut: true as const } : {};
  switch (type) {
    case 'text': {
      const whole = cut.cut ? head.subarray(0, wholeCharacters(head)) : head;
      return { type, size, text: decoder.decode(whole), ...cut };
    }
    case 'number':
      return { type, size, ...numberFields(head) };
    case 'bool':
      return { type, size, bool: head[0] === 1 };
    default:
      return {
        type,
        size,
        hex: bytesToHex(head),
        ...cut,
        ...(value.formats ? { formats: value.formats } : {}),
      };
  }
}
