import { BitInt } from '@shared/data-access/bitint';
import { SignMap } from '@shared/data-access/signmap';
import { boolean, literal, number, object, union, enum as zEnum, infer as zInfer } from 'zod/mini';

export type BitIntResolution = 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;

export const BitIntResolutions: BitIntResolution[] = [8, 16, 32, 64, 128, 256, 512, 1024];

export const BitIntAvailableResolutions: BitIntResolution[] = [32, 64, 128, 256, 512, 1024];

export const BitIntResolutionSchema = union([
  literal(8),
  literal(16),
  literal(32),
  literal(64),
  literal(128),
  literal(256),
  literal(512),
  literal(1024),
]);

export type BitColorResolution = 32;

export const ColorRGBAParts = {
  Red: 'red',
  Green: 'green',
  Blue: 'blue',
  Alpha: 'alpha',
} as const;

export type ColorRGBAPartName = keyof typeof ColorRGBAParts;
export type ColorRGBAPart = (typeof ColorRGBAParts)[ColorRGBAPartName];

export const ColorTypes = {
  RGBA: 'RGBA',
} as const;

export type ColorTypeName = keyof typeof ColorTypes;
export type ColorType = (typeof ColorTypes)[ColorTypeName];

export const BlockTypes = {
  Integer: 'integer',
  Float: 'float',
  Color32: 'color32',
} as const;

export type BlockTypeName = keyof typeof BlockTypes;
export type BlockType = (typeof BlockTypes)[BlockTypeName];

export const BlockTypeSchema = zEnum(Object.values(BlockTypes));

export type BlockIndex = number;

export type NumberBase = number; // 2 to 64

export type SignMode = 'signed' | 'unsigned';

export type BlockFocus = [BlockType | null, BitIntResolution | null, BlockIndex | null];

export const BitOperations = {
  BitwiseNot: 'bitwise-not',
  BitwiseAnd: 'bitwise-and',
  BitwiseOr: 'bitwise-or',
  BitwiseXor: 'bitwise-xor',
  ShiftLeft: 'shift-left',
  ShiftRight: 'shift-right',
  ShiftRightUnsigned: 'shift-right-unsigned',
} as const;

export type BitOperationName = keyof typeof BitOperations;
export type BitOperation = (typeof BitOperations)[BitOperationName];

export type BitnumOperations =
  | 'all'
  | 'none'
  | 'random'
  | typeof BitOperations.BitwiseNot
  | typeof BitOperations.ShiftLeft
  | typeof BitOperations.ShiftRight
  | typeof BitOperations.ShiftRightUnsigned
  | typeof BitOperations.BitwiseAnd
  | typeof BitOperations.BitwiseOr
  | typeof BitOperations.BitwiseXor;

export type DependentBitnumOperation = Extract<
  BitnumOperations,
  typeof BitOperations.BitwiseAnd | typeof BitOperations.BitwiseOr | typeof BitOperations.BitwiseXor
>;

export const DependentBitnumOperations: DependentBitnumOperation[] = [
  BitOperations.BitwiseAnd,
  BitOperations.BitwiseOr,
  BitOperations.BitwiseXor,
];

export const FlagOptions = {
  ScrollLockHorizontal: 'scroll-lock-horizontal',
} as const;

export type FlagOptionName = keyof typeof FlagOptions;
export type FlagOption = (typeof FlagOptions)[FlagOptionName];

export const NumberDefinitionSchema = object({
  type: BlockTypeSchema,
  bits: number(),
  visible: boolean(),
});

export type NumberDefinition = zInfer<typeof NumberDefinitionSchema>;

export const Default64BitNumberDefinitions: NumberDefinition[] = [
  { type: 'integer', bits: 32, visible: true },
  { type: 'integer', bits: 16, visible: true },
  { type: 'integer', bits: 8, visible: true },
  { type: 'color32', bits: 32, visible: true },
];

export const DefaultIntConverters = ['A2', 'A8', 'A16'];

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
