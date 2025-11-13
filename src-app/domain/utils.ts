import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorNumberNodeData,
} from '@shared/tools/words/domain/blocks';
import { BitInt } from '@shared/data-access/bitint';

export function isBitIntNumberNode(
  node: CalculatorNode | null | undefined
): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Number;
  data: CalculatorNumberNodeData;
  refId?: null | undefined;
} {
  return (
    node?.type === CalculatorNodeTypes.Number &&
    node.refId == null &&
    node.data != null &&
    node.data.int instanceof BitInt
  );
}

export function isReferencedNumberNode(
  node: CalculatorNode | null | undefined
): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Number;
  data?: null;
  refId: string;
} {
  return node?.type === CalculatorNodeTypes.Number && node.refId != null && node.data == null;
}
