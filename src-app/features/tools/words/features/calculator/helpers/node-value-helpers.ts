import { BitInt } from '@shared/data-access/bitint';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { integerSignAdjust } from '@utils/integer/convert';
import type { BitsSheetReference } from '@/words/stores/calculator-store';

/**
 * Extracts the interpreted numeric value from a calculator number node.
 * Handles both referenced and inline number nodes, applying sign interpretation.
 */
export function getNumberNodeIntValue(
  node: CalculatorNode,
  refNumber: BitsSheetReference | null
): bigint {
  if (node.type !== CalculatorNodeTypes.Number) {
    return 0n;
  }

  let unsignedValue: bigint;
  let resolution: BitIntResolution;
  let isSigned: boolean;

  if (refNumber) {
    unsignedValue = refNumber.int.getValue();
    resolution = refNumber.int.getResolution();
    isSigned = refNumber.signMap.getTop(resolution) ?? false;
  } else if (node.data?.int) {
    unsignedValue = node.data.int.getValue();
    resolution = node.data.int.getResolution();
    isSigned = node.data.signMap?.getTop(resolution) ?? false;
  } else {
    return 0n;
  }

  return integerSignAdjust({
    value: unsignedValue,
    bits: resolution,
    signed: isSigned,
  });
}

/**
 * `target` with its low `width` bits replaced by `value`'s; the other bits and the resolution are
 * kept. A `width` at or above the target's resolution replaces the whole value (masked to it).
 */
export function mergeLowBits(target: BitInt, value: bigint, width: number): BitInt {
  const merged = BitInt.fromBitInt(target);
  merged.setWordOf(0, Math.min(width, target.getResolution()), value);
  return merged;
}
