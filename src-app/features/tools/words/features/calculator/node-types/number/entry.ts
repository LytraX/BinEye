import { Resolution } from '@shared/format/words';
import {
  getBitLength,
  getRequiredBitsForSigned,
  pickResolution,
} from '@ui/controls/compact-number/shared/compact-number';

/** A Number's value as its rows read it: the stored bits, their width and the sign flag */
export interface NumberNodeEntryState {
  /** The bit pattern, masked to `intResolution` */
  int: bigint;
  intResolution: Resolution;
  signed: boolean;
}

/**
 * An edit of a Number (its own value, not a Number Link's):
 * - `decimal`: a value typed in the decimal row, as written (negative or not);
 * - `pattern`: a bit pattern typed in a format row (hex, octal, the other ASCII alphabets);
 * - `word`: a pattern at the current width (the FLOAT row's encoding, a bit of the bit strip);
 * - `sign`: the sign chip.
 */
export type NumberNodeEntry =
  | { kind: 'decimal'; value: bigint }
  | { kind: 'pattern'; value: bigint }
  | { kind: 'word'; value: bigint }
  | { kind: 'sign'; signed: boolean };

const MAX_RESOLUTION: Resolution = 1024;

function mask(value: bigint, bits: number): bigint {
  return value & ((1n << BigInt(bits)) - 1n);
}

/** The smallest stored width that holds `value` read signed or not; `null` when none does */
function widthFor(value: bigint, signed: boolean): Resolution | null {
  const bits = signed ? getRequiredBitsForSigned(value) : getBitLength(value);
  return bits <= MAX_RESOLUTION ? (pickResolution(bits) as Resolution) : null;
}

/**
 * A Number after an edit of one of its rows (the Number node's sign and width rules):
 * - the sign chip changes only the flag: same bits, same width (signed 8-bit `0x80` reads -128,
 *   unsigned 128);
 * - a negative decimal makes the Number signed, in the smallest width that holds it;
 * - a non-negative decimal keeps the flag, in the smallest width that holds the value read that
 *   way (signed 200 needs 16 bits). A value that no signed width holds (2^1023 and up) is the
 *   one exception: it is stored unsigned, the only reading that keeps it;
 * - a format row's pattern keeps the flag, in the smallest width that holds its bits (`0x80` is
 *   8 bits, then reads -128 when signed);
 * - a word (the FLOAT row, the bit strip) keeps the flag and the width.
 */
export function numberNodeEntry(
  state: NumberNodeEntryState,
  entry: NumberNodeEntry
): NumberNodeEntryState {
  switch (entry.kind) {
    case 'sign':
      return { ...state, signed: entry.signed };

    case 'word':
      return { ...state, int: mask(entry.value, state.intResolution) };

    case 'decimal': {
      const { value } = entry;
      const signed = value < 0n || state.signed;
      const width = widthFor(value, signed);
      if (width === null) {
        // Wider than any signed width: a non-negative value is read unsigned, a negative one keeps
        // its low bits (the decimal row never takes one below -2^1023)
        return {
          int: mask(value, MAX_RESOLUTION),
          intResolution: MAX_RESOLUTION,
          signed: value < 0n,
        };
      }
      return { int: mask(value, width), intResolution: width, signed };
    }

    case 'pattern': {
      // A pattern is its bits: a negative one (never typed in a format row) is read as a decimal
      if (entry.value < 0n) {
        return numberNodeEntry(state, { kind: 'decimal', value: entry.value });
      }
      const width = widthFor(entry.value, false) ?? MAX_RESOLUTION;
      return { int: mask(entry.value, width), intResolution: width, signed: state.signed };
    }
  }
}
