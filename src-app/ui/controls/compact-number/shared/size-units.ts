/**
 * Sizes in a number field (task 144; UI.md, "Number fields that read sizes"): a count of bytes typed
 * with a unit, for the fields whose owner turns it on (`CompactNumberInput`'s `sizeUnits`;
 * BitsMixer's parameters marked `"unit": "bytes"`). The field still stores and shows the number;
 * the unit is only how it was typed, and the hint beside it.
 *
 * - **Read:** an integer or a decimal, then a unit, with or without a space, in either case: IEC's
 *   `KiB` `MiB` `GiB` `TiB` (1,024 based), SI's `kB` `MB` `GB` `TB` (1,000 based), and `B`. A
 *   decimal counts only when it gives a whole number of bytes (`1.5 MiB` is 1,572,864; `1.3 KiB`
 *   isn't). A sign is read; whether a negative is taken is the field's range's to say.
 * - **Not read here:** an integer alone and `0x…` (the field's own forms, read first, so `1B` in a
 *   hex field is 0x1B); anything else (`1 G`, `1 gig`, `1e9`) is refused, in words.
 * - **The hint:** a value in the largest IEC unit that divides it exactly ("1 GiB", "-2 KiB"),
 *   nothing for a value no unit divides or under 1 KiB.
 */

/** Each unit's bytes, by its name in lower case */
const UNITS: ReadonlyMap<string, bigint> = new Map([
  ['b', 1n],
  ['kib', 1n << 10n],
  ['mib', 1n << 20n],
  ['gib', 1n << 30n],
  ['tib', 1n << 40n],
  ['kb', 1000n],
  ['mb', 1000n ** 2n],
  ['gb', 1000n ** 3n],
  ['tb', 1000n ** 4n],
]);

/** The units the hint names, largest first */
const IEC: readonly (readonly [string, bigint])[] = [
  ['TiB', 1n << 40n],
  ['GiB', 1n << 30n],
  ['MiB', 1n << 20n],
  ['KiB', 1n << 10n],
];

/** A size typed: its bytes, or why it isn't one */
export type SizeText =
  | { kind: 'bytes'; value: bigint }
  /** A number and a unit, but not a whole number of bytes ("1.3 KiB") */
  | { kind: 'notWhole' }
  /** Not a number with a unit this reads ("1 G", "1 gig", "1e9", "abc") */
  | { kind: 'notSize' };

// A sign, digits (thousands separators allowed between them), maybe a decimal part, maybe a space,
// then letters
const SIZE = /^([-+]?)\s*(\d(?:[\d,_]*\d)?)(?:\.(\d+))?\s*([a-z]+)$/i;

/** A typed text as a size (the field's own forms, an integer and `0x…`, are read before this) */
export function readSize(text: string): SizeText {
  const m = SIZE.exec(text.trim());
  if (!m) return { kind: 'notSize' };
  const [, sign, whole, fraction = '', unit] = m;
  const bytes = UNITS.get(unit.toLowerCase());
  if (bytes === undefined) return { kind: 'notSize' };
  const scale = 10n ** BigInt(fraction.length);
  const scaled = BigInt(whole.replace(/[,_]/g, '') + fraction) * bytes;
  if (scaled % scale !== 0n) return { kind: 'notWhole' };
  const value = scaled / scale;
  return { kind: 'bytes', value: sign === '-' ? -value : value };
}

/** The value in the largest IEC unit that divides it exactly ("1 GiB"), or null */
export function sizeHint(value: bigint): string | null {
  if (value === 0n) return null;
  const size = value < 0n ? -value : value;
  for (const [name, bytes] of IEC) {
    if (size % bytes === 0n) return `${(value / bytes).toLocaleString('en-US')} ${name}`;
  }
  return null;
}
