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

export type BitnumOperations =
  | 'all'
  | 'none'
  | 'random'
  | 'bitwise-not'
  | 'shift-left'
  | 'shift-right'
  | 'shift-right-unsigned'
  | 'bitwise-and'
  | 'bitwise-or'
  | 'bitwise-xor';

export type DependentBitnumOperation = Extract<
  BitnumOperations,
  'bitwise-and' | 'bitwise-or' | 'bitwise-xor'
>;

export const DependentBitnumOperations: DependentBitnumOperation[] = [
  'bitwise-and',
  'bitwise-or',
  'bitwise-xor',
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
