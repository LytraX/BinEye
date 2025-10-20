import { gt, int, object, infer as zInfer } from 'zod/mini';
import { BinEyeToolSchema } from '../tools';

export const BineyeDocumentDataSchema = object({
  version: int().check(gt(0)),
  tool: BinEyeToolSchema,
});

export type BineyeDocumentData = zInfer<typeof BineyeDocumentDataSchema>;

export function isBinEyeDocumentData(data: unknown): data is BineyeDocumentData {
  return BineyeDocumentDataSchema.safeParse(data).success;
}
