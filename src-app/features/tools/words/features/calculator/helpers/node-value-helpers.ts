import { NumberSheetV2 } from '@shared/format/words';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import { integerSignAdjust } from '@shared/utils/integer/convert';
import { isTopSigned } from '@shared/tools/words/node-types/number/model';

/**
 * Extracts the interpreted numeric value from a calculator number node.
 * Handles both referenced and inline number nodes, applying sign interpretation.
 */
export function getNumberNodeIntValue(
  node: CalculatorNode,
  refNumber: NumberSheetV2 | null
): bigint {
  if (node.type !== CalculatorNodeTypes.Number) {
    return 0n;
  }

  const source = refNumber ?? (node.refId === null ? node : null);

  if (!source) {
    return 0n;
  }

  return integerSignAdjust({
    value: source.int,
    bits: source.intResolution,
    signed: isTopSigned(source.signMap, source.intResolution),
  });
}
