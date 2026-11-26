import { boolean, literal, number, object, union, enum as zEnum, infer as zInfer } from 'zod/mini';

// `1` is a value width only (OPERATION.md, "1-bit values"): 1-bit flags and compare results exist
// inside the app. A file still cannot store 1 bit - `ResolutionSchema` (format/words/schema.ts) is
// the list of widths a file may hold, and it deliberately keeps `1` out.
export type BitIntResolution = 1 | 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024;

export const BitIntResolutions: BitIntResolution[] = [1, 8, 16, 32, 64, 128, 256, 512, 1024];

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

export const BitOperations = {
  BitwiseNot: 'bitwise-not',
  BitwiseAnd: 'bitwise-and',
  BitwiseOr: 'bitwise-or',
  BitwiseXor: 'bitwise-xor',
  ShiftLeft: 'shift-left',
  ShiftRight: 'shift-right',
  ShiftRightUnsigned: 'shift-right-unsigned',
  // Arithmetic (4.1, OPERATION.md "Arithmetic")
  Add: 'add',
  Sub: 'sub',
  Mul: 'mul',
  Div: 'div',
  Mod: 'mod',
  Negate: 'negate',
  Absolute: 'absolute',
  Min: 'min',
  Max: 'max',
  // Bits (4.1, OPERATION.md "Bits")
  RotateLeft: 'rotate-left',
  RotateRight: 'rotate-right',
  Popcount: 'popcount',
  LeadingZeros: 'leading-zeros',
  TrailingZeros: 'trailing-zeros',
  HighestBit: 'highest-bit',
  Parity: 'parity',
  BitTest: 'bit-test',
  // Compare (4.1, OPERATION.md "Compare")
  Equals: 'equals',
  NotEquals: 'not-equals',
  LessThan: 'less-than',
  LessOrEqual: 'less-or-equal',
  // Width and sign (4.1, OPERATION.md "Width and sign")
  SignExtend: 'sign-extend',
  ZeroExtend: 'zero-extend',
  Truncate: 'truncate',
  Resize: 'resize',
  AsSigned: 'as-signed',
  AsUnsigned: 'as-unsigned',
  // Gates (4.1, GATES.md "The new gates")
  BitwiseNand: 'bitwise-nand',
  BitwiseNor: 'bitwise-nor',
  BitwiseXnor: 'bitwise-xnor',
  // Composites (4.1, GATES.md "Built-in composites")
  HalfAdder: 'half-adder',
  FullAdder: 'full-adder',
  Mux: 'mux',
  // Float arithmetic (4.2, FLOAT_OPERATION.md "Arithmetic")
  FloatAdd: 'float-add',
  FloatSub: 'float-sub',
  FloatMul: 'float-mul',
  FloatDiv: 'float-div',
  FloatSqrt: 'float-sqrt',
  FloatFma: 'float-fma',
  FloatNegate: 'float-negate',
  FloatAbsolute: 'float-absolute',
  FloatMin: 'float-min',
  FloatMax: 'float-max',
  // Float compares and conversions (4.2, FLOAT_OPERATION.md "Compare", "Conversions")
  FloatEquals: 'float-equals',
  FloatLessThan: 'float-less-than',
  FloatLessOrEqual: 'float-less-or-equal',
  FloatUnordered: 'float-unordered',
  IntToFloat: 'int-to-float',
  FloatToInt: 'float-to-int',
  FloatConvert: 'float-convert',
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
