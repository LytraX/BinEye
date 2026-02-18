import {
  CalculatorNode,
  CalculatorNodeTypes,
  CalculatorNumberNodeData,
  CalculatorNodeMapperTypes,
  CalculatorNodeMonitorTypes,
} from '@shared/tools/words/domain/nodes';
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

export function isMapperNode(node: CalculatorNode | null | undefined): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Mapper;
} {
  return node?.type === CalculatorNodeTypes.Mapper;
}

export function isBitsMapperNode(
  node: CalculatorNode | null | undefined
): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Mapper;
  mapType: typeof CalculatorNodeMapperTypes.Bits;
} {
  return (
    node?.type === CalculatorNodeTypes.Mapper && node.mapType === CalculatorNodeMapperTypes.Bits
  );
}

export function isColor32MapperNode(
  node: CalculatorNode | null | undefined
): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Mapper;
  mapType: typeof CalculatorNodeMapperTypes.Color32;
} {
  return (
    node?.type === CalculatorNodeTypes.Mapper && node.mapType === CalculatorNodeMapperTypes.Color32
  );
}

export function isMonitorNode(node: CalculatorNode | null | undefined): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Monitor;
} {
  return node?.type === CalculatorNodeTypes.Monitor;
}

export function isNumberMonitorNode(
  node: CalculatorNode | null | undefined
): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Monitor;
  monitorType: typeof CalculatorNodeMonitorTypes.Number;
} {
  return (
    node?.type === CalculatorNodeTypes.Monitor &&
    node.monitorType === CalculatorNodeMonitorTypes.Number
  );
}

export function isColorMonitorNode(
  node: CalculatorNode | null | undefined
): node is CalculatorNode & {
  type: typeof CalculatorNodeTypes.Monitor;
  monitorType: typeof CalculatorNodeMonitorTypes.Color;
} {
  return (
    node?.type === CalculatorNodeTypes.Monitor &&
    node.monitorType === CalculatorNodeMonitorTypes.Color
  );
}
