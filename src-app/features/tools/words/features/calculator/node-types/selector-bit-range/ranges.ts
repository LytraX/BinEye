/**
 * Bit Range selector ranges: limits, the next range, labels and values. Each range is an output
 * port whose id is the range's `id`. Spec: docs/en/architecture/sheets/calculator/nodes/SELECTOR.md.
 */
import { BIT_RANGE_MAX_END, type BitRange } from '@shared/format/document';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import type { PortDescription } from '@features/node-canvas/geometry/ports';
import type { ComputedValue } from '../../hooks/use-node-values';

export type { BitRange };

/** A range without its id: what the user edits */
export type BitRangeBits = Pick<BitRange, 'start' | 'length'>;

/** The range a new Bit Range selector starts with: bits 0–7 */
export const DEFAULT_BIT_RANGE: BitRangeBits = { start: 0, length: 8 };

/**
 * The range within the limits: `start` ≥ 0, `length` ≥ 1, `start + length` ≤ 1024. The start is
 * clamped first, so an edited start keeps its value and the length shrinks to fit.
 */
export function clampBitRange({ start, length }: BitRangeBits): BitRangeBits {
  const clampedStart = Math.min(Math.max(0, Math.trunc(start)), BIT_RANGE_MAX_END - 1);
  return {
    start: clampedStart,
    length: Math.min(Math.max(1, Math.trunc(length)), BIT_RANGE_MAX_END - clampedStart),
  };
}

/** A range added after `ranges`: right after the last one's end, as long, within the limits */
export function nextBitRange(ranges: readonly BitRange[]): BitRangeBits {
  const last = ranges[ranges.length - 1];
  return last
    ? clampBitRange({ start: last.start + last.length, length: last.length })
    : DEFAULT_BIT_RANGE;
}

/** The range's highest bit */
function rangeEnd({ start, length }: BitRangeBits): number {
  return start + length - 1;
}

/** The port label: the bit range, low–high (`8–15`), or the bit (`8`) */
export function bitRangeLabel(range: BitRangeBits): string {
  return range.length === 1 ? `${range.start}` : `${range.start}–${rangeEnd(range)}`;
}

/** The port tooltip: `Bits 8–15 (8 bits)`, or `Bit 8` */
export function bitRangeDescription(range: BitRangeBits): PortDescription {
  return range.length === 1
    ? { key: 'tools.words.nodes.bitRange.bitDescription', values: { bit: range.start } }
    : {
        key: 'tools.words.nodes.bitRange.rangeDescription',
        values: { range: bitRangeLabel(range), length: range.length },
      };
}

/**
 * The smallest resolution that holds `length` bits: a range's output width. The floor at 8 is
 * deliberate: 1 is a value width (OPERATION.md, "1-bit values"), but a selector never emits one -
 * this rounds a 1-bit range up to 8 bits on purpose.
 */
export function bitRangeResolution(length: number): BitIntResolution {
  let bits = 8;
  while (bits < length) bits *= 2;
  return bits as BitIntResolution;
}

/** Whether the range exists for an input of `inputBits` (it ends inside it) */
export function isBitRangeValid(range: BitRangeBits, inputBits: number): boolean {
  return range.start + range.length <= inputBits;
}

/** The range's value: `(input >> start) & mask(length)`; `null` past the input's width */
export function bitRangeValue(
  input: NonNullable<ComputedValue>,
  range: BitRangeBits
): ComputedValue {
  if (!isBitRangeValid(range, input.bits)) {
    return null;
  }
  const mask = (1n << BigInt(range.length)) - 1n;
  return {
    value: (input.value >> BigInt(range.start)) & mask,
    bits: bitRangeResolution(range.length),
    signed: false,
  };
}
