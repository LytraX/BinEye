/**
 * The usual prefixes in a number field (task 150; UI.md, "Number fields read 0x, 0b and 0o"): `0x1F`,
 * `0b1010`, `0o17`, in either case, in a field of any base, with a leading `-` where the field takes
 * negatives (its range says), and `_` between digits (`0xFFFF_FFFF`) as C++, Python and JavaScript
 * write them. Exact at any width: the digits are read into a BigInt.
 *
 * - **Read after the field's own forms:** a text the field's base reads as it is stays the field's
 *   (`0b12` in a hex field is 0xB12, as `1B` there is 0x1B, task 144), and so does `0x…` in a hex
 *   field. A prefix is read when the field's base can't read the text.
 * - **The prefix's base** is the field's base after a commit, so what was typed stays as typed (the
 *   owner's base chip turns to 16, 2 or 8).
 * - **Refused in words:** digits that aren't the prefix's base (`0x1G`), nothing after the prefix
 *   (`0x`), a size's unit after it (`0x10 MiB`: sizes and prefixes don't mix). Out of range is the
 *   field's to say, as for any number.
 */

/** A prefix's base, by its letter in lower case */
const PREFIXES: ReadonlyMap<string, 2 | 8 | 16> = new Map([
  ['x', 16],
  ['b', 2],
  ['o', 8],
]);

/** The units size-units.ts reads, for the refusal of `0x10 MiB` */
const SIZE_UNIT = /^(.*?)\s*(kib|mib|gib|tib|kb|mb|gb|tb|b)$/i;

/** A typed text read for a prefix */
export type PrefixedText =
  /** No prefix: not this reader's */
  | { kind: 'none' }
  | { kind: 'number'; value: bigint; base: 2 | 8 | 16 }
  /** A digit the prefix's base doesn't have (`0x1G`: `G`), or `_` not between two digits */
  | { kind: 'prefixDigits'; base: 2 | 8 | 16; found: string }
  /** Nothing after the prefix (`0x`, `-0b`) */
  | { kind: 'prefixEmpty'; base: 2 | 8 | 16 }
  /** A size's unit after a prefixed number (`0x10 MiB`) */
  | { kind: 'prefixUnit'; base: 2 | 8 | 16 };

const PREFIXED = /^([-+]?)0([xbo])(.*)$/is;

/** The digits of `base`, `_` between two of them; the first character that isn't, or null */
function badDigit(digits: string, base: number): string | null {
  for (let i = 0; i < digits.length; i++) {
    const c = digits[i];
    if (c === '_') {
      const before = i > 0 && digits[i - 1] !== '_';
      const after = i + 1 < digits.length && digits[i + 1] !== '_';
      if (!before || !after) return c;
      continue;
    }
    const d = parseInt(c, 36);
    if (Number.isNaN(d) || d >= base) return c;
  }
  return null;
}

/** A typed text with a `0x`, `0b` or `0o` prefix, after a sign */
export function readPrefixed(text: string): PrefixedText {
  const m = PREFIXED.exec(text.trim());
  if (!m) return { kind: 'none' };
  const [, sign, letter, rest] = m;
  const base = PREFIXES.get(letter.toLowerCase());
  if (base === undefined) return { kind: 'none' };
  if (rest === '') return { kind: 'prefixEmpty', base };
  const found = badDigit(rest, base);
  if (found !== null) {
    // A number then a unit: say that sizes don't take a prefix, not that `M` isn't a digit
    const unit = SIZE_UNIT.exec(rest);
    if (unit && unit[1] !== '' && badDigit(unit[1], base) === null) {
      return { kind: 'prefixUnit', base };
    }
    return { kind: 'prefixDigits', base, found };
  }
  let value = 0n;
  const b = BigInt(base);
  for (const c of rest) if (c !== '_') value = value * b + BigInt(parseInt(c, 36));
  return { kind: 'number', value: sign === '-' ? -value : value, base };
}

/**
 * `_` between two digits (letters too, for bases past 10) taken out, as a field reads `1_000` or
 * `FFFF_FFFF` in its own base; the text unchanged when it isn't one number so written
 */
export function withoutDigitSeparators(text: string): string {
  const t = text.trim();
  return /^[-+]?[0-9a-z]+(?:_[0-9a-z]+)+$/i.test(t) ? t.replace(/_/g, '') : text;
}
