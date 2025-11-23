import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import { BitOperation } from './blocks';

export type CalculatorNodeId = string;
export const CalculatorNodeTypes = {
  Number: 'number',
  Operation: 'operation',
  Selector: 'selector',
  Mapper: 'mapper',
  Converter: 'converter',
  Output: 'output',
} as const;
export type CalculatorNodeType = (typeof CalculatorNodeTypes)[keyof typeof CalculatorNodeTypes];

export const CalculatorNodeMapperTypes = {
  Bits: 'bits',
  Color32: 'color32',
} as const;
export type CalculatorNodeMapperType =
  (typeof CalculatorNodeMapperTypes)[keyof typeof CalculatorNodeMapperTypes];

export const CalculatorNodeSelectorTypes = {
  IntegerWords: 'integer-words',
  ColorRGBA: 'color-rgba',
  BitRange: 'bit-range',
} as const;
export type CalculatorNodeSelectorType =
  (typeof CalculatorNodeSelectorTypes)[keyof typeof CalculatorNodeSelectorTypes];

export type CalculatorConnectionId = string;
export const CalculatorConnectionPointTypes = {
  Transmitter: 'transmitter',
  Receiver: 'receiver',
} as const;
export type CalculatorConnectionPointType =
  (typeof CalculatorConnectionPointTypes)[keyof typeof CalculatorConnectionPointTypes];

export const CalculatorConnectionPointSubtypes = {
  Mapper: 'mapper',
} as const;
export type CalculatorConnectionPointSubtype =
  (typeof CalculatorConnectionPointSubtypes)[keyof typeof CalculatorConnectionPointSubtypes];

export interface CalculatorConnection {
  id: string;
  pointType: CalculatorConnectionPointType;
}

export interface CalculatorNumberNodeData {
  int: BitInt;
  signMap: SignMap;
}

export type CalculatorNode = {
  id: CalculatorNodeId;
  x: number;
  y: number;
  connections: Record<CalculatorConnectionId, string | null | string[]>;
} & (
  | {
      type: typeof CalculatorNodeTypes.Number;
      refId?: string | null;
      data?: CalculatorNumberNodeData | null;
    }
  | {
      type: typeof CalculatorNodeTypes.Operation;
      operation: BitOperation;
      inputCount?: number; // Dynamic input count for operations like AND, OR (min: 2, max: 6)
    }
  | {
      type: typeof CalculatorNodeTypes.Mapper;
      mapType: CalculatorNodeMapperType;
    }
  | {
      type: typeof CalculatorNodeTypes.Selector;
      selectorType: CalculatorNodeSelectorType;
    }
);
