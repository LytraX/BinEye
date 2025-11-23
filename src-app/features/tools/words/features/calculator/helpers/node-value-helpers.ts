import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { integerSignAdjust } from '@utils/integer/convert';
import { BitsSheetReference } from '@/words/stores/calculator-store';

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
