/** Sizes and bytes as BitsMixer shows them: binary units, hex in pairs */

const UNITS = ['KiB', 'MiB', 'GiB', 'TiB'];

/** A byte count: `17 B`, `64 KiB`, `1.9 MiB`, `2 GiB` (one decimal under 100, none from 100) */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let v = bytes / 1024;
  let u = 0;
  while (v >= 1024 && u < UNITS.length - 1) {
    v /= 1024;
    u++;
  }
  const text = v >= 100 || Number.isInteger(v) ? Math.round(v).toString() : v.toFixed(1);
  return `${text.replace(/\.0$/, '')} ${UNITS[u]}`;
}

/** Bytes as hex pairs separated by spaces: `89 50 4e 47` */
export function hexPairs(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const pairs: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    const count = Math.min(4096, bytes.length - offset);
    for (let i = 0; i < count; i++) pairs[i] = HEX_PAIR[bytes[offset + i]];
    pairs.length = count;
    chunks.push(pairs.join(' '));
  }
  return chunks.join(' ');
}

const HEX_PAIR = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** An offset as hex, at least `digits` digits */
export function hexOffset(offset: number, digits: number): string {
  return offset.toString(16).padStart(digits, '0');
}

/** How many hex digits the offsets of a value of this size need (at least 8) */
export function offsetDigits(size: number): number {
  let digits = 8;
  while (digits < 16 && size > 16 ** digits) digits++;
  return digits;
}

/** A byte as the hex view's text column shows it: printable ASCII, else a dot */
export function asciiOf(byte: number): string {
  return byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.';
}

/**
 * A `text` value's first line, for its result strip (bitsmixer-nodes.md 4.1), from its first bytes
 * (UTF-8). A character cut at the end of `head` is left out when the value goes on; controls show
 * as their Unicode pictures (a tab as a space). `more`: the value goes on past the line.
 *
 * `utf16`: the bytes are UTF-16 (an XML or HTML record of a UTF-16 input, whose source
 * is read as UTF-16, as the Tree view reads it); a BOM isn't shown, and a unit or a surrogate pair
 * cut at the end is left out.
 */
export function firstLine(
  head: Uint8Array,
  size: number | null,
  utf16?: 'le' | 'be'
): { text: string; more: boolean } {
  const complete = size !== null && size <= head.length;
  let bytes = head;
  if (utf16) {
    if (!complete) {
      bytes = bytes.subarray(0, bytes.length & ~1);
      // A high surrogate cut from its low one
      if (bytes.length >= 2) {
        const hi = utf16 === 'le' ? bytes[bytes.length - 1] : bytes[bytes.length - 2];
        if (hi >= 0xd8 && hi <= 0xdb) bytes = bytes.subarray(0, bytes.length - 2);
      }
    }
  } else if (!complete) {
    // Drop a sequence cut at the end: at most 3 bytes back to its lead byte
    for (let back = 1; back <= Math.min(3, bytes.length); back++) {
      const b = bytes[bytes.length - back];
      if (b < 0x80) break;
      if (b >= 0xc0) {
        const need = b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : 2;
        if (need > back) bytes = bytes.subarray(0, bytes.length - back);
        break;
      }
    }
  }
  const all = new TextDecoder(utf16 ? `utf-16${utf16}` : 'utf-8').decode(bytes);
  const nl = all.indexOf('\n');
  const line = (nl >= 0 ? all.slice(0, nl) : all).replace(/\r$/, '');
  const text = Array.from(line, c => {
    const cp = c.codePointAt(0) ?? 0;
    if (cp === 9) return ' ';
    if (cp < 0x20) return String.fromCodePoint(0x2400 + cp);
    if (cp === 0x7f) return String.fromCodePoint(0x2421);
    return c;
  }).join('');
  return { text, more: nl >= 0 || !complete };
}
