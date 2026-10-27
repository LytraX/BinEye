/**
 * FROZEN COPY. DO NOT EDIT.
 *
 * The document schema of the published BinEye 1.5.4 (master cf760fa), copied for the golden tests
 * so that what 1.5.4 accepts stays testable after the real schema changes (D3: a number-only
 * document saved by 2.x must still open in 1.5.4).
 *
 * Copied from `git show master:<path>`:
 * - src-shared/typescript/tools/words/domain/blocks.ts: BitIntResolutionSchema, BlockTypes,
 *   BlockTypeSchema, NumberDefinitionSchema
 * - src-shared/typescript/domain/tools.ts: BinEyeTools, BinEyeToolSchema
 * - src-shared/typescript/domain/fs/document.ts: BineyeDocumentDataSchema
 * - src-shared/typescript/tools/words/domain/sheet.ts: BigIntFromJSONSchema,
 *   BitsSheetDocumentRecordSchema, BitsSheetDocumentDataSchema, WordsDocumentDataSchema,
 *   isWordsDocumentData
 * The only change is that the four files are merged into this one (imports between them removed).
 * 1.5.4 also uses zod/mini, so the zod imports are unchanged.
 *
 * Note: on load 1.5.4 then calls BigInt(sheet.int) (sheets-store.ts loadWordsDocument), which
 * throws for a string BigInt() can't parse. That call is not part of the schema.
 */
import {
  array,
  boolean,
  extend,
  gt,
  int,
  literal,
  number,
  object,
  optional,
  record,
  string,
  union,
  enum as zEnum,
  infer as zInfer,
} from 'zod/mini';

// blocks.ts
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

export const BlockTypes = {
  Integer: 'integer',
  Float: 'float',
  Color32: 'color32',
} as const;

export const BlockTypeSchema = zEnum(Object.values(BlockTypes));

export const NumberDefinitionSchema = object({
  type: BlockTypeSchema,
  bits: number(),
  visible: boolean(),
});

// tools.ts
export const BinEyeTools = {
  Words: 'words',
} as const;

export const BinEyeToolSchema = zEnum(Object.values(BinEyeTools));

// document.ts
export const BineyeDocumentDataSchema = object({
  version: int().check(gt(0)),
  tool: BinEyeToolSchema,
});

// sheet.ts
export const BigIntFromJSONSchema = union([string(), int()]);

export const BitsSheetDocumentRecordSchema = object({
  id: string(),
  displayName: string(),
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

export const WordsDocumentDataSchema = extend(BineyeDocumentDataSchema, {
  sheets: array(BitsSheetDocumentDataSchema),
});

export type WordsDocumentData = zInfer<typeof WordsDocumentDataSchema>;

export function isWordsDocumentData(data: unknown): data is WordsDocumentData {
  const res = WordsDocumentDataSchema.safeParse(data);
  return res.success;
}
