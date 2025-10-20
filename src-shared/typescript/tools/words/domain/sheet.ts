import {
  object,
  string,
  int,
  record,
  boolean,
  array,
  union,
  extend,
  optional,
  infer as zInfer,
} from 'zod/mini';
import { BineyeDocumentDataSchema } from '@shared/domain/fs/document';
import {
  BitIntResolution,
  BitIntResolutionSchema,
  NumberDefinition,
  NumberDefinitionSchema,
} from './blocks';

export interface BitsSheetDocumentRecord {
  id: string;
  displayName: string;
  int: bigint;
  intResolution: BitIntResolution;
  signMap: Map<string, boolean>;
  numberDefinitions: NumberDefinition[];
  converters?: string[];
}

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
