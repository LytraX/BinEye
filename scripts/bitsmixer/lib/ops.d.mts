/** What TypeScript reads of ops.mjs: the documentation's build (scripts/docs) */
import type { OpSpec, OpTexts } from '../../../src-shared/typescript/tools/bitsmixer/op-spec';

export declare const REPO: string;

export interface LoadedOp {
  /** Its folder, and the folder's path from `src-shared/ops` with `/` */
  dir: string;
  rel: string;
  spec: OpSpec;
  texts: OpTexts;
}

export declare function loadOps(opsDir?: string, options?: { exclude?: string[] }): LoadedOp[];

export declare function loadEngineTexts(opsDir?: string): { errors: Record<string, string> };
