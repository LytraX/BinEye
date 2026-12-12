import {
  DIALECT,
  COMMENT_KIND,
  FLAG,
  FORMAT,
  HTML_STYLE,
  isCommentString,
  isMarkup,
  keyRange,
  keyTextOf,
  sourceText,
  textOf,
  STYLE,
  XML_STYLE,
  unescapeJsonBody,
  type RecordItem,
  type RecordTrailer,
} from '@shared/tools/bitsmixer/record/record';
import { builtJson, COPY_MAX, fieldJson, itemValueText, jsonText, type ReadRecord } from './copy';
import { isBuiltRecord } from './record-origin';
import {
  csvWindows,
  markupWindows,
  tomlWindows,
  yamlBlockWindows,
  yamlFlowWindows,
  type DecodeWindow,
} from './scalar-windows';

export const VALUE_PAGE = 64 * 1024;
export interface ValuePage {
  text: string;
  last: boolean;
}

export type RowValue = 'key' | 'value' | 'keyValue' | 'json';
export type ValueProblem = 'tooLarge' | 'nonFinite' | 'nothing' | 'changed';

export class RowValueError extends Error {
  constructor(readonly problem: ValueProblem) {
    super(problem);
  }
}

export function guardRowRead(read: ReadRecord, current: () => boolean): ReadRecord {
  return async (offset, length) => {
    const check = () => {
      if (!current()) throw new RowValueError('changed');
    };
    check();
    try {
      const bytes = await read(offset, length);
      check();
      return bytes;
    } catch (error) {
      check();
      throw error;
    }
  };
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

/** Raw lengths give exact UTF-8 sizes when the serializer only removes fixed delimiters. */
export function combinedCopyTooLarge(
  item: RecordItem,
  trailer: RecordTrailer | null,
  bytes: (offset: number, length: number) => Uint8Array | undefined
): boolean {
  if (!rowHasKey(item)) return false;
  const key = item.keyLength <= VALUE_PAGE ? bytes(item.keyOffset, item.keyLength) : undefined;
  const json =
    (item.format === FORMAT.json || item.format === FORMAT.plist) && item.dialect !== DIALECT.json5;
  const keySize = key
    ? utf8Size(keyTextOf(item, key, true))
    : json && !(item.flags & FLAG.keyEscapes)
      ? item.keyLength - 2
      : item.format === FORMAT.xml && !item.utf16
        ? item.keyLength
        : null;
  if (keySize === null || (isBuiltRecord(trailer) && builtContainer(item))) return false;
  const raw = item.length <= VALUE_PAGE ? bytes(item.offset, item.length) : undefined;
  const valueSize = raw
    ? utf8Size(itemValueText(item, raw))
    : json && item.kind === 'string' && !(item.flags & FLAG.valueEscapes)
      ? item.length - 2
      : !item.utf16 &&
          ((json && item.kind !== 'string') ||
            builtContainer(item) ||
            item.kind === 'element' ||
            item.kind === 'document' ||
            (item.format === FORMAT.csv && (item.style & STYLE.valueMask) === STYLE.plain))
        ? item.length
        : null;
  return valueSize !== null && keySize + 1 + valueSize > COPY_MAX;
}

const utf8Size = (text: string) => new TextEncoder().encode(text).length;

function copyValueText(item: RecordItem, bytes: Uint8Array, what: RowValue) {
  if (what !== 'json') return itemValueText(item, bytes);
  if (item.format === FORMAT.fields) return fieldJson(item, bytes);
  return isMarkup(item.format) ? sourceText(item, bytes) : jsonText(bytes);
}

function checkedText(text: string) {
  checkLimit(utf8Size(text));
  return text;
}

/** A loaded scalar can start a plain text write in the original click. */
export function cachedRowText(
  bytes: (offset: number, length: number) => Uint8Array | undefined,
  trailer: RecordTrailer,
  item: RecordItem,
  what: RowValue
): string | undefined {
  let key = '';
  if (what === 'key' || what === 'keyValue') {
    if (!rowHasKey(item) || item.keyLength > VALUE_PAGE) return;
    const raw = bytes(item.keyOffset, item.keyLength);
    if (raw?.length !== item.keyLength) return;
    key = keyTextOf(item, raw, true);
  }
  if (what === 'key') return checkedText(key);
  if (
    item.length > VALUE_PAGE ||
    (isBuiltRecord(trailer) && (what === 'json' || builtContainer(item)))
  )
    return;
  const raw = bytes(item.offset, item.length);
  if (raw?.length !== item.length) return;
  const value = copyValueText(item, raw, what);
  return checkedText(what === 'keyValue' ? key + '\n' + value : value);
}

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
      value = copyValueText(item, bytes, what);
    }
    text = what === 'keyValue' ? key + '\n' + value : value;
  }
  return checkedText(text);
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
  jsonString = false,
  ignoreBOM = jsonString
): AsyncGenerator<ValuePage> {
  if (!length) {
    yield { text: '', last: true };
    return;
  }
  const decoder = new TextDecoder(encoding, { ignoreBOM });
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

async function* formatWindows(
  pages: AsyncIterable<ValuePage>,
  format: DecodeWindow
): AsyncGenerator<ValuePage> {
  for await (const { text, last } of pages) {
    const formatted = format(text, last);
    if (formatted || last) yield { text: formatted, last };
  }
}

function piWindows(html: boolean, decode: DecodeWindow): DecodeWindow {
  const target = html ? /^[A-Za-z0-9_-]+/ : /^[^ \t\r\n]+/;
  const white = html ? /^[\t\n\f\r ]+/ : /^[ \t\r\n]+/;
  let readingTarget = true;
  let readingSpace = true;
  return (text, last) => {
    if (readingTarget) {
      text = text.slice(target.exec(text)?.[0].length ?? 0);
      readingTarget = text.length === 0;
    }
    if (!readingTarget && readingSpace) {
      text = text.slice(white.exec(text)?.[0].length ?? 0);
      readingSpace = text.length === 0;
    }
    return decode(text, last);
  };
}

async function* markupValuePages(
  read: ReadRecord,
  item: RecordItem,
  pageSize: number
): AsyncGenerator<ValuePage> {
  const { offset, length, kind, utf16, flags, style } = item;
  const html = item.format === FORMAT.html;
  const encoding = utf16 ? 'utf-16' + utf16 : 'utf-8';
  const unit = utf16 ? 2 : 1;
  let head = 0;
  let tail = 0;
  const mixed = !html && (kind === 'cdata' || (style & XML_STYLE.mixed) !== 0);
  const attribute = kind === 'attribute';
  const refs =
    attribute ||
    (kind === 'text' &&
      (html ? !(style & HTML_STYLE.raw) : !!(flags & FLAG.valueEscapes) || mixed));
  if (kind === 'comment') {
    head = html ? style & HTML_STYLE.headMask : 4;
    tail = html ? (style >> HTML_STYLE.tailShift) & 7 : 3;
  } else if (attribute) {
    const first = html && length ? (await read(offset, 1))[0] : undefined;
    if (!html || first === 0x22 || first === 0x27) head = tail = 1;
  } else if (kind === 'pi') {
    head = 2;
    if (!html) tail = 2;
    else {
      const end = await read(offset + Math.max(0, length - 2), Math.min(2, length));
      const last = end[end.length - 1];
      tail = last === 0x3e ? (end[0] === 0x3f ? 2 : 1) : last === 0x3f ? 1 : 0;
    }
  } else if (html && kind === 'cdata') {
    const decoder = new TextDecoder();
    if (decoder.decode(await read(offset, Math.min(9, length))) === '<![CDATA[') head = 9;
    if (decoder.decode(await read(offset + Math.max(0, length - 3), Math.min(3, length))) === ']]>')
      tail = 3;
  }
  const pages = sourcePages(
    read,
    offset + head * unit,
    Math.max(0, length - (head + tail) * unit),
    encoding,
    pageSize,
    false,
    head !== 0
  );
  if (kind === 'number' || kind === 'string' || (!html && kind === 'text' && !refs && !mixed)) {
    yield* pages;
    return;
  }
  const decode = markupWindows({
    html,
    refs: refs || mixed,
    attribute,
    mixed,
    tokens: !html && attribute && !!(style & XML_STYLE.tokens),
  });
  yield* formatWindows(pages, kind === 'pi' ? piWindows(html, decode) : decode);
}

/** Source text and typed scalars share bounded reads and preserve tokens across window edges. */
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
  if (format === FORMAT.fields) {
    // A leaf read by its type: its bytes are at most a page's worth past COPY_MAX's text
    checkLimit(kind === 'string' ? length * 2 : length);
    yield* textPages(textOf(item, await read(offset, length), true), pageSize);
    return;
  }
  const head =
    length > 0 && (format === FORMAT.json || format === FORMAT.plist)
      ? (await read(offset, 1))[0]
      : undefined;
  if (head === 0x22 && length >= 2 && (format === FORMAT.json || kind === 'string')) {
    yield* sourcePages(read, offset + 1, length - 2, 'utf-8', pageSize, true);
    return;
  }
  if (
    isMarkup(format) &&
    ['attribute', 'text', 'cdata', 'comment', 'pi', 'number', 'string'].includes(kind)
  ) {
    yield* markupValuePages(read, item, pageSize);
    return;
  }
  let mark = 0;
  let tail = 0;
  let decode: DecodeWindow | undefined;
  const style = item.style & STYLE.valueMask;
  if (kind === 'string' && format !== FORMAT.json) {
    if (isCommentString(item)) {
      const kind = ((item.style >> 14) & 3) + 1;
      mark = kind === COMMENT_KIND.hash ? 1 : 2;
      tail = kind === COMMENT_KIND.block ? 2 : 0;
    } else if (format === FORMAT.yaml) {
      if (style === STYLE.literal || style === STYLE.folded) {
        decode = yamlBlockWindows(style === STYLE.folded, item.count);
      } else {
        mark = tail = style === STYLE.double || style === STYLE.single ? 1 : 0;
        decode = yamlFlowWindows(style);
      }
    } else if (format === FORMAT.toml) {
      mark = tail =
        style === STYLE.literal || style === STYLE.folded
          ? 3
          : style === STYLE.single || style === STYLE.double
            ? 1
            : 0;
      if (style !== STYLE.plain && style !== STYLE.single) decode = tomlWindows(style);
    } else if (format === FORMAT.csv && style === STYLE.double) {
      mark = tail = 1;
      decode = csvWindows();
    }
  }
  const pages = sourcePages(
    read,
    offset + mark,
    Math.max(0, length - mark - tail),
    item.utf16 ? 'utf-16' + item.utf16 : 'utf-8',
    pageSize,
    false,
    mark !== 0 && !isCommentString(item)
  );
  yield* decode ? formatWindows(pages, decode) : pages;
}
