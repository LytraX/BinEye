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
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    if (i) s += ' ';
    s += bytes[i].toString(16).padStart(2, '0');
  }
  return s;
}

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
