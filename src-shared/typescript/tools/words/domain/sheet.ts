import {
  object,
  string,
  bigint,
  number,
  record,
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
  int,
  regex,
  _default as zDefault,
  infer as zInfer,
  input as zInput,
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
}

// Decimal (optionally negative) or 0x / 0b / 0o prefixed, as accepted by BigInt()
const BIGINT_STRING = /^(-?\d+|0x[0-9a-f]+|0b[01]+|0o[0-7]+)$/i;

/** Integer from JSON (string, safe integer number, or bigint), output as bigint */
export const BigIntFromJSONSchema = pipe(
  union([string().check(regex(BIGINT_STRING)), int(), bigint()]),
  transform(value => BigInt(value))
);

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

/** Number sheet as parsed from a document (int is a bigint) */
export type BitsSheetDocumentData = zInfer<typeof BitsSheetDocumentDataSchema>;
/** Number sheet as stored in a document file (JSON) */
export type BitsSheetDocumentFileData = zInput<typeof BitsSheetDocumentDataSchema>;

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
          optional(record(string(), boolean())),
          transform(signMap => {
            return new SignMap(new Map(Object.entries(signMap ?? {})));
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
});

export const CalculatorSheetDocumentDataSchema = CalculatorSheetDocumentRecordSchema;

/** Calculator sheet as parsed from a document (number node data revived as BitInt/SignMap) */
export type CalculatorSheetDocumentData = zInfer<typeof CalculatorSheetDocumentDataSchema>;
/** Calculator sheet as stored in a document file (JSON) */
export type CalculatorSheetDocumentFileData = zInput<typeof CalculatorSheetDocumentDataSchema>;
export type CalculatorNodeFileData = zInput<typeof CalculatorNodeSchema>;

export const WordsDocumentDataSchema = extend(BineyeDocumentDataSchema, {
  sheets: array(
    discriminatedUnion('type', [BitsSheetDocumentDataSchema, CalculatorSheetDocumentDataSchema])
  ),
});

/** Words document as parsed (see parseWordsDocumentData): ready to load into the app */
export type WordsDocumentData = zInfer<typeof WordsDocumentDataSchema>;
/** Words document as stored in a file (JSON) */
export type WordsDocumentFileData = zInput<typeof WordsDocumentDataSchema>;

/**
 * Validate document file data and return the parsed result, with integers as bigint and calculator
 * number node data as BitInt/SignMap. Returns null when the data isn't a valid Words document.
 */
export function parseWordsDocumentData(data: unknown): WordsDocumentData | null {
  const res = WordsDocumentDataSchema.safeParse(data);
  return res.success ? res.data : null;
}

/** Whether `data` is valid Words document file data (JSON shape, before parsing) */
export function isWordsDocumentFileData(data: unknown): data is WordsDocumentFileData {
  return WordsDocumentDataSchema.safeParse(data).success;
}
