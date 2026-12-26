/**
 * Clipboard text for the hex editor (UI.md, "The Input node's editor"):
 * - **Paste** in the hex column: hex text gives its bytes. Spaces, newlines, commas, colons,
 *   semicolons, `0x` or `\x` before a byte, and brackets around a C or JSON array are allowed:
 *   `de ad be ef`, `DEADBEEF`, `0xde, 0xad`, `{0x01, 0x02};`, `\xde\xad`, `de:ad:be:ef`. Anything else
 *   is text, pasted as its UTF-8 bytes (and the editor says so, once). The text column always
 *   pastes text.
 * - **Paste** on the sheet: only text that can be nothing else than hex (`hexOnly`).
 * - **Copy** gives the selection as hex pairs (`de ad be ef`) from the hex column, and as text from
 *   the text column.
 *
 * What is pasted can be megabytes: it's read in one pass, as a regular expression that repeats a
 * group over all of it overflows the stack.
 */

/** The value of the hex digit at `at`, or -1 */
function digitAt(text: string, at: number): number {
  const c = text.charCodeAt(at);
  if (c >= 48 && c <= 57) return c - 48;
  const letter = c | 32;
  return letter >= 97 && letter <= 102 ? letter - 87 : -1;
}

/** The byte of the pair of digits at `at`, or -1 */
function pairAt(text: string, at: number): number {
  const high = digitAt(text, at);
  const low = digitAt(text, at + 1);
  return high < 0 || low < 0 ? -1 : high * 16 + low;
}

/** Whether `\s` matches it */
const isBlank = (text: string, at: number): boolean => {
  const c = text.charCodeAt(at);
  return c === 32 || (c >= 9 && c <= 13) || (c > 127 && /\s/.test(text[at]));
};

const isBetween = (text: string, at: number): boolean =>
  isBlank(text, at) || text[at] === ',' || text[at] === ';' || text[at] === ':';

const isEscape = (text: string, at: number): boolean => text[at] === '\\' && text[at + 1] === 'x';

const isPrefix = (text: string, at: number): boolean =>
  text[at] === '0' && (text[at + 1] === 'x' || text[at + 1] === 'X');

/** The bytes of pasted hex text, or null when it isn't hex */
export function parseHexPaste(input: string): Uint8Array | null {
  const text = input.trim();
  let at = 0;
  let end = text.length;
  // A C or JSON array: its brackets and a trailing semicolon go
  if ('[{('.includes(text[0] ?? ' ')) at = 1;
  let last = end - 1;
  if (text[last] === ';') last--;
  while (last > at && isBlank(text, last)) last--;
  if (last >= at && ']})'.includes(text[last])) end = last;

  const out = new Uint8Array((end - at + 1) >> 1);
  let n = 0;
  for (;;) {
    while (at < end && isBetween(text, at)) at++;
    if (at >= end) break;
    if (isEscape(text, at)) {
      // `\xde\xad` in one token: each `\x` is a byte
      do {
        const high = at + 2 < end ? digitAt(text, at + 2) : -1;
        if (high < 0) return null;
        const low = at + 3 < end ? digitAt(text, at + 3) : -1;
        out[n++] = low < 0 ? high : high * 16 + low;
        at += low < 0 ? 3 : 4;
      } while (at < end && isEscape(text, at));
      if (at < end && !isBetween(text, at)) return null;
      continue;
    }
    const prefixed = isPrefix(text, at);
    if (prefixed) at += 2;
    else if (text[at] === 'h' || text[at] === 'H') at++;
    const from = at;
    while (at + 1 < end && pairAt(text, at) >= 0) {
      out[n++] = pairAt(text, at);
      at += 2;
    }
    // `0x1` is the byte 01; an odd count of digits without a prefix isn't bytes
    if (prefixed && at === from && at < end && digitAt(text, at) >= 0)
      out[n++] = digitAt(text, at++);
    if (at === from || (at < end && !isBetween(text, at))) return null;
  }
  return n ? out.slice(0, n) : null;
}

/** One number of at least this many bytes can only be hex: `0x89504E47` */
const NUMBER_BYTES = 4;
/** Fewer pairs than this can be anything: paper sizes, a seat, a grade */
const MIN_PAIRS = 3;

/**
 * The bytes of text that can only be hex, else null: pairs apart from each other (`89 50 4E`,
 * `89:50:4e`, `89-50-4E`), marked bytes (`\x89\x50`, `0x89, 0x50`) or one long number (`0x89504E47`).
 * Digits together (`20271`) or in pairs (`12:30:45`, `10 20 30`) are never taken for it, nor `deadbeef`
 */
export function hexOnly(input: string): Uint8Array | null {
  const text = input.trim();
  if (isPrefix(text, 0)) return markedBytes(text) ?? numberBytes(text);
  return isEscape(text, 0) ? markedBytes(text) : pairsApart(text);
}

function markedBytes(text: string): Uint8Array | null {
  const out = new Uint8Array(text.length >> 2);
  let n = 0;
  for (let at = 0; at < text.length; ) {
    if (!isEscape(text, at) && !isPrefix(text, at)) return null;
    const byte = pairAt(text, at + 2);
    at += 4;
    if (byte < 0 || digitAt(text, at) >= 0) return null;
    out[n++] = byte;
    while (at < text.length && text[at] !== ':' && isBetween(text, at)) at++;
  }
  return n > 1 ? out.slice(0, n) : null;
}

function numberBytes(text: string): Uint8Array | null {
  const count = (text.length - 2) / 2;
  if (count < NUMBER_BYTES || !Number.isInteger(count)) return null;
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const byte = pairAt(text, 2 + i * 2);
    if (byte < 0) return null;
    out[i] = byte;
  }
  return out;
}

/**
 * Pairs apart by one thing all over, lines aside: a line can end on it too. A table's cells and its
 * column have a pair each as well (`BE`, `DE`, `CA`): a tab, or no line with several, is no hex
 */
function pairsApart(text: string): Uint8Array | null {
  const out = new Uint8Array((text.length + 1) / 3 + 1);
  let n = 0;
  let apart = '';
  let inLine = 0;
  let hasSeveral = false;
  let hasLetter = false;
  for (let at = 0; at < text.length; ) {
    const byte = pairAt(text, at);
    if (byte < 0) return null;
    out[n++] = byte;
    hasLetter ||= byte >> 4 > 9 || (byte & 15) > 9;
    hasSeveral ||= ++inLine > 1;
    at += 2;
    let mark = text[at] === ':' || text[at] === '-' ? text[at++] : '';
    const from = at;
    let isNewLine = false;
    let hasTab = false;
    for (; at < text.length && isBlank(text, at); at++) {
      if (text[at] === '\n' || text[at] === '\r') isNewLine = true;
      else if (text[at] !== ' ' && !isNewLine) hasTab = true;
    }
    if (hasTab) return null;
    if (isNewLine) inLine = 0;
    else if (at > from) {
      if (mark) return null;
      mark = ' ';
    } else if (!mark && at < text.length) return null;
    if (mark && apart && mark !== apart) return null;
    apart ||= mark;
  }
  return n >= MIN_PAIRS && hasLetter && hasSeveral ? out.slice(0, n) : null;
}

/** Bytes as the hex column's copy: lower-case pairs, a space between bytes */
export function hexCopyText(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    if (i) s += ' ';
    s += bytes[i].toString(16).padStart(2, '0');
  }
  return s;
}
