import { enum as zEnum } from 'zod/mini';

export const BinEyeTools = {
  Words: 'words',
} as const;

export type BinEyeTool = (typeof BinEyeTools)[keyof typeof BinEyeTools];
export type BinEyeToolName = keyof typeof BinEyeTools;

export const BinEyeToolSchema = zEnum(Object.values(BinEyeTools));

export function isBinEyeTool(tool: unknown): tool is BinEyeTool {
  return Object.values(BinEyeTools).includes(tool as BinEyeTool);
}
