/**
 * Words' reference, made by Words' own module (src-app/features/tools/words/features/docs/
 * reference.ts) from the lists the app reads. That module imports as the app does, by aliases, so
 * Vite's runner loads it; what it gives is JSON.
 */
import path from 'node:path';
import { runnerImport } from 'vite';
import tsconfigPaths from 'vite-tsconfig-paths';
import { REPO } from '../bitsmixer/lib/ops.mjs';
import type { DocLanguage } from '../../src-shared/typescript/docs/address';
import type { NodesReference } from '../../src-shared/typescript/docs/nodes-reference';

const MODULE = 'src-app/features/tools/words/features/docs/reference.ts';

export interface PictureFile {
  src: string;
  width: number;
  height: number;
}

interface ReferenceModule {
  wordsReference: (language: DocLanguage, picture: PictureFile) => NodesReference;
}

/** The reference, and the files it was made from */
export async function readWordsReference(
  language: DocLanguage,
  picture: PictureFile
): Promise<{ reference: NodesReference; files: string[] }> {
  const { module, dependencies } = await runnerImport<ReferenceModule>(path.join(REPO, MODULE), {
    configFile: false,
    root: REPO,
    logLevel: 'warn',
    plugins: [tsconfigPaths({ root: REPO })],
  });
  return {
    reference: module.wordsReference(language, picture),
    files: [MODULE, ...dependencies].map(file => path.resolve(REPO, file)),
  };
}
