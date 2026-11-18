/**
 * The bytes field's logic (bitsmixer-nodes.md 4.2, `bytes`): a value is kept as hex; it is typed
 * as hex digits (spaces, colons and a `0x` allowed) or as UTF-8 text, and shown grouped in 4-byte
 * groups. A length constraint (`len`: one length, a list, or a range) colours the length chip.
 */

/** A length constraint, as an op's spec gives it */
export type LengthConstraint = number | number[] | { min?: number; max?: number };

/** How many bytes a group of the hex view holds */
export const GROUP_BYTES = 4;

const HEX = /^[0-9a-fA-F]*$/;

/** Hex digits typed by a person, as clean lower-case hex; null when it isn't whole bytes of hex */
export function parseHexInput(input: string): string | null {
  let s = input.replace(/[\s:_-]/g, '');
  if (s.startsWith('0x') || s.startsWith('0X')) s = s.slice(2);
  if (!HEX.test(s) || s.length % 2 !== 0) return null;
  return s.toLowerCase();
}

/** The hex of a text's UTF-8 bytes */
export function textToHex(text: string): string {
  return bytesToHex(new TextEncoder().encode(text));
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** The byte count of a hex value */
export function hexLength(hex: string): number {
  return hex.length / 2;
}

/** Hex in groups of `GROUP_BYTES`: `2b7e1516 28aed2a6` */
export function groupHex(hex: string, groupBytes = GROUP_BYTES): string {
  const step = groupBytes * 2;
  const groups: string[] = [];
  for (let i = 0; i < hex.length; i += step) groups.push(hex.slice(i, i + step));
  return groups.join(' ');
}

/**
 * The value as text: its UTF-8, with each byte that isn't valid UTF-8 or is a control character
 * written as `\xNN`, so the text form never hides a byte
 */
export function hexToText(hex: string): string {
  const bytes = hexToBytes(hex);
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    const n =
      b < 0x80
        ? 1
        : b >= 0xc2 && b < 0xe0
          ? 2
          : b >= 0xe0 && b < 0xf0
            ? 3
            : b >= 0xf0 && b < 0xf5
              ? 4
              : 0;
    let ok = n > 0 && i + n <= bytes.length;
    for (let k = 1; ok && k < n; k++) ok = (bytes[i + k] & 0xc0) === 0x80;
    if (ok) {
      const ch = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(i, i + n));
      const cp = ch.codePointAt(0) ?? 0;
      if (ch.length > 0 && cp !== 0xfffd && cp >= 0x20 && cp !== 0x7f && cp !== 0x5c) {
        out += ch;
        i += n;
        continue;
      }
      if (cp === 0x5c) {
        out += '\\\\';
        i += 1;
        continue;
      }
    }
    out += `\\x${b.toString(16).padStart(2, '0')}`;
    i += 1;
  }
  return out;
}

/** Text typed in the text form: UTF-8, where `\xNN` is a byte and `\\` a backslash */
export function parseTextInput(text: string): string {
  let hex = '';
  let plain = '';
  const flush = () => {
    if (plain) hex += textToHex(plain);
    plain = '';
  };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && text[i + 1] === '\\') {
      plain += '\\';
      i++;
    } else if (
      text[i] === '\\' &&
      text[i + 1] === 'x' &&
      HEX.test(text.slice(i + 2, i + 4)) &&
      text.slice(i + 2, i + 4).length === 2
    ) {
      flush();
      hex += text.slice(i + 2, i + 4).toLowerCase();
      i += 3;
    } else {
      plain += text[i];
    }
  }
  flush();
  return hex;
}

/** Whether a length meets the constraint (no constraint: any) */
export function lengthOk(length: number, constraint: LengthConstraint | undefined): boolean {
  if (constraint === undefined) return true;
  if (typeof constraint === 'number') return length === constraint;
  if (Array.isArray(constraint)) return constraint.includes(length);
  return (
    (constraint.min === undefined || length >= constraint.min) &&
    (constraint.max === undefined || length <= constraint.max)
  );
}

/** The lengths a constraint allows, in words: `16`, `16, 24 or 32`, `at least 1`, `1 to 64` */
export function lengthsText(constraint: LengthConstraint, or = 'or'): string {
  if (typeof constraint === 'number') return String(constraint);
  if (Array.isArray(constraint)) {
    return constraint.length === 1
      ? String(constraint[0])
      : `${constraint.slice(0, -1).join(', ')} ${or} ${constraint[constraint.length - 1]}`;
  }
  if (constraint.min !== undefined && constraint.max !== undefined) {
    return `${constraint.min}–${constraint.max}`;
  }
  if (constraint.min !== undefined) return `≥ ${constraint.min}`;
  if (constraint.max !== undefined) return `≤ ${constraint.max}`;
  return '';
}
