import {
  object,
  string,
  bigint,
  number,
  record,
  map,
  boolean,
  array,
  union,
  discriminatedUnion,
  extend,
  optional,
  nullable,
  literal,
  transform,
  pipe,
  _default as zDefault,
  infer as zInfer,
} from 'zod/mini';
import { BineyeDocumentDataSchema } from '@shared/domain/fs/document';
import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import {
  BitIntResolution,
  BitIntResolutionSchema,
  NumberDefinition,
  NumberDefinitionSchema,
  BitOperations,
} from './blocks';
import {
  CalculatorNode,
  CalculatorNodeMapperTypes,
  CalculatorNodeMonitorTypes,
  CalculatorNodeSelectorTypes,
  CalculatorNodeTypes,
} from './nodes';

export type SheetId = string;
export type SheetTypeNumber = 'number';
export type SheetTypeCalculator = 'calculator';
export const SheetTypes = {
  Number: 'number',
  Calculator: 'calculator',
} as const;

export type SheetType = (typeof SheetTypes)[keyof typeof SheetTypes];

export interface SheetDocumentRecord {
  id: string;
  type: SheetType;
  displayName: string;
}

export interface BitsSheetDocumentRecord extends SheetDocumentRecord {
  type: SheetTypeNumber;
  int: bigint;
  intResolution: BitIntResolution;
  signMap: Map<string, boolean>;
  numberDefinitions: NumberDefinition[];
  converters?: string[];
}

export interface Point {
  x: number;
  y: number;
}

export interface CalculatorSheetDocumentRecord extends SheetDocumentRecord {
  type: SheetTypeCalculator;
  zoom: number;
  pan: Point;
  nodes: CalculatorNode[];
  connectionPoints?: Record<string, Point>;
}

export const BigIntFromJSONSchema = union([string(), bigint()]);

export const SheetDocumentRecordSchema = object({
  id: string(),
  displayName: string(),
});

export const BitsSheetDocumentRecordSchema = extend(SheetDocumentRecordSchema, {
  type: zDefault(optional(literal(SheetTypes.Number)), SheetTypes.Number),
  int: BigIntFromJSONSchema,
  intResolution: BitIntResolutionSchema,
  signMap: record(string(), boolean()),
  numberDefinitions: array(NumberDefinitionSchema),
  converters: optional(array(string())),
});

export const BitsSheetDocumentDataSchema = extend(BitsSheetDocumentRecordSchema, {
  signMap: optional(record(string(), boolean())),
});

export type BitsSheetDocumentData = zInfer<typeof BitsSheetDocumentDataSchema>;

export const PanPositionSchema = object({
  x: number(),
  y: number(),
});

export const ConnectionPositionSchema = object({
  x: number(),
  y: number(),
});

export const CalculatorNodeCommonSchema = object({
  id: string(),
  x: number(),
  y: number(),
  connections: record(string(), union([string(), nullable(string()), array(string())])),
});

export const CalculatorNodeNumberSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Number),
  refId: optional(nullable(string())),
  data: optional(
    nullable(
      object({
        int: pipe(
          object({
            value: BigIntFromJSONSchema,
            resolution: BitIntResolutionSchema,
          }),
          transform(data => {
            return new BitInt(data.value, data.resolution);
          })
        ),
        signMap: pipe(
          optional(map(string(), boolean())),
          transform(signMap => {
            return new SignMap(signMap);
          })
        ),
      })
    )
  ),
});

export const CalculatorNodeOperatorSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Operation),
  operation: union([
    literal(BitOperations.BitwiseNot),
    literal(BitOperations.BitwiseAnd),
    literal(BitOperations.BitwiseOr),
    literal(BitOperations.BitwiseXor),
    literal(BitOperations.ShiftLeft),
    literal(BitOperations.ShiftRight),
    literal(BitOperations.ShiftRightUnsigned),
  ]),
  inputCount: optional(number()),
});

export const CalculatorNodeMapperSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Mapper),
  mapType: union([
    literal(CalculatorNodeMapperTypes.Bits),
    literal(CalculatorNodeMapperTypes.Color32),
  ]),
});

export const CalculatorNodeSelectorSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Selector),
  selectorType: union([
    literal(CalculatorNodeSelectorTypes.IntegerWords),
    literal(CalculatorNodeSelectorTypes.ColorRGBA),
    literal(CalculatorNodeSelectorTypes.BitRange),
  ]),
});

export const CalculatorNodeMonitorNumberSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Monitor),
  monitorType: literal(CalculatorNodeMonitorTypes.Number),
  converters: array(string()),
  signed: boolean(),
});

export const CalculatorNodeMonitorColorSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Monitor),
  monitorType: literal(CalculatorNodeMonitorTypes.Color),
});

export const CalculatorNodeMonitorBitsSchema = extend(CalculatorNodeCommonSchema, {
  type: literal(CalculatorNodeTypes.Monitor),
  monitorType: literal(CalculatorNodeMonitorTypes.Bits),
});

export const CalculatorNodeMonitorSchema = discriminatedUnion('monitorType', [
  CalculatorNodeMonitorNumberSchema,
  CalculatorNodeMonitorColorSchema,
  CalculatorNodeMonitorBitsSchema,
]);

export const CalculatorNodeSchema = discriminatedUnion('type', [
  CalculatorNodeNumberSchema,
  CalculatorNodeOperatorSchema,
  CalculatorNodeMapperSchema,
  CalculatorNodeSelectorSchema,
  CalculatorNodeMonitorSchema,
]);

export const CalculatorSheetDocumentRecordSchema = extend(SheetDocumentRecordSchema, {
  type: literal(SheetTypes.Calculator),
  zoom: number(),
  pan: PanPositionSchema,
  nodes: array(CalculatorNodeSchema),
  connectionPoints: optional(record(string(), ConnectionPositionSchema)),
});

export const CalculatorSheetDocumentDataSchema = CalculatorSheetDocumentRecordSchema;

export type CalculatorSheetDocumentData = zInfer<typeof CalculatorSheetDocumentDataSchema>;

export const WordsDocumentDataSchema = extend(BineyeDocumentDataSchema, {
  sheets: array(
    discriminatedUnion('type', [BitsSheetDocumentDataSchema, CalculatorSheetDocumentDataSchema])
  ),
});

export type WordsDocumentData = zInfer<typeof WordsDocumentDataSchema>;

export function isWordsDocumentData(data: unknown): data is WordsDocumentData {
  const res = WordsDocumentDataSchema.safeParse(data);
  return res.success;
}
