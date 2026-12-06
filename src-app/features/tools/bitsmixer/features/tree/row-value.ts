import {
  FORMAT,
  HTML_STYLE,
  keyRange,
  keyTextOf,
  sourceText,
  unescapeJsonBody,
  type RecordItem,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { builtJson, COPY_MAX, itemValueText, jsonText, type ReadRecord } from './copy';
import { isBuiltRecord } from './record-origin';

export const VALUE_PAGE = 64 * 1024;
export interface ValuePage {
  text: string;
  last: boolean;
}

export type RowValue = 'key' | 'value' | 'keyValue' | 'json';
export type ValueProblem = 'tooLarge' | 'nonFinite' | 'nothing';

export class RowValueError extends Error {
  constructor(readonly problem: ValueProblem) {
    super(problem);
  }
}

export function rowHasKey(item: RecordItem): boolean {
  return (
    !!keyRange(item) ||
    (item.format === FORMAT.html && item.kind === 'element' && !!(item.style & HTML_STYLE.implied))
  );
}

export async function readRowKey(read: ReadRecord, item: RecordItem): Promise<string | null> {
  if (!rowHasKey(item)) return null;
  const bytes = await readRange(read, item.keyOffset, item.keyLength);
  return keyTextOf(item, bytes, true);
}

function checkLimit(length: number) {
  if (length > COPY_MAX) throw new RowValueError('tooLarge');
}

async function builtText(read: ReadRecord, trailer: RecordTrailer, item: RecordItem) {
  const got = await builtJson(read, trailer, item);
  if (got === 'tooLarge' || got === 'nonFinite') throw new RowValueError(got);
  return got;
}

const builtContainer = (item: RecordItem) => item.kind === 'array' || item.kind === 'object';

export async function copyRowText(
  read: ReadRecord,
  trailer: RecordTrailer,
  item: RecordItem,
  what: RowValue
): Promise<string> {
  let key = '';
  if (what === 'key' || what === 'keyValue') {
    checkLimit(item.keyLength);
    const got = await readRowKey(read, item);
    if (got === null) throw new RowValueError('nothing');
    key = got;
  }
  let text = key;
  if (what !== 'key') {
    let value: string;
    if (isBuiltRecord(trailer) && (what === 'json' || builtContainer(item))) {
      value = await builtText(read, trailer, item);
    } else {
      checkLimit(item.length);
      const bytes = await read(item.offset, item.length);
      if (bytes.length !== item.length) throw new Error('Incomplete value');
      value =
        what === 'json'
          ? item.format === FORMAT.xml || item.format === FORMAT.html
            ? sourceText(item, bytes)
            : jsonText(bytes)
          : itemValueText(item, bytes);
    }
    text = what === 'keyValue' ? key + '\n' + value : value;
  }
  checkLimit(new TextEncoder().encode(text).length);
  return text;
}

async function* bytePages(read: ReadRecord, offset: number, length: number, pageSize: number) {
  for (let from = 0; from < length; from += pageSize) {
    const n = Math.min(pageSize, length - from);
    const bytes = await read(offset + from, n);
    if (bytes.length !== n) throw new Error('Incomplete value');
    yield { bytes, last: from + n === length };
  }
}

async function readRange(read: ReadRecord, offset: number, length: number) {
  const result = new Uint8Array(length);
  let from = 0;
  for await (const { bytes } of bytePages(read, offset, length, VALUE_PAGE)) {
    result.set(bytes, from);
    from += bytes.length;
  }
  return result;
}

/** Leaves a partial escape or a potential surrogate pair for the next window. */
function jsonBoundary(text: string): number {
  const token = /[^\\]+|\\(?:u[0-9a-f]{4}(?:\\u[dD][c-f][0-9a-f]{2})?|[^u])/iy;
  let end = 0;
  for (let match = token.exec(text); match; match = token.exec(text)) {
    if (/^\\u[dD][89ab][0-9a-f]{2}$/i.test(match[0]) && text.length - token.lastIndex < 6) break;
    end = token.lastIndex;
  }
  return end;
}

export async function* sourcePages(
  read: ReadRecord,
  offset: number,
  length: number,
  encoding = 'utf-8',
  pageSize = VALUE_PAGE,
  jsonString = false
): AsyncGenerator<ValuePage> {
  if (!length) {
    yield { text: '', last: true };
    return;
  }
  const decoder = new TextDecoder(encoding, { ignoreBOM: jsonString });
  let carry = '';
  for await (const { bytes, last } of bytePages(read, offset, length, pageSize)) {
    const text = carry + decoder.decode(bytes, { stream: !last });
    if (!jsonString) {
      if (text || last) yield { text, last };
      continue;
    }
    const cut = last ? text.length : jsonBoundary(text);
    carry = text.slice(cut);
    if (cut || last) yield { text: unescapeJsonBody(text.slice(0, cut)), last };
  }
}

export function* textPages(text: string, pageSize = VALUE_PAGE): Generator<ValuePage> {
  let start = 0;
  do {
    let end = Math.min(start + pageSize, text.length);
    if (end < text.length && /[\uDC00-\uDFFF]/u.test(text[end])) end++;
    yield { text: text.slice(start, end), last: end === text.length };
    start = end;
  } while (start < text.length);
}

/** Source and ordinary JSON strings stream. Scalar styles with whole-value rules use their serializer. */
export async function* rowValuePages(
  read: ReadRecord,
  trailer: RecordTrailer,
  item: RecordItem,
  pageSize = VALUE_PAGE
): AsyncGenerator<ValuePage> {
  if (isBuiltRecord(trailer) && builtContainer(item)) {
    yield* textPages(await builtText(read, trailer, item), pageSize);
    return;
  }
  const { offset, length, format, kind } = item;
  const head =
    length > 0 && (format === FORMAT.json || format === FORMAT.plist)
      ? (await read(offset, 1))[0]
      : undefined;
  if (head === 0x22 && length >= 2 && (format === FORMAT.json || kind === 'string')) {
    yield* sourcePages(read, offset + 1, length - 2, 'utf-8', pageSize, true);
    return;
  }
  const markup = format === FORMAT.xml || format === FORMAT.html;
  if (
    (kind === 'string' && format !== FORMAT.json) ||
    (markup && ['attribute', 'text', 'cdata', 'comment', 'pi', 'number'].includes(kind))
  ) {
    yield* textPages(itemValueText(item, await readRange(read, offset, length)), pageSize);
    return;
  }
  yield* sourcePages(read, offset, length, item.utf16 ? 'utf-16' + item.utf16 : 'utf-8', pageSize);
}
