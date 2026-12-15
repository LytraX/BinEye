/**
 * The references of the tools' nodes, each made by the tool's own module from the lists the app
 * reads: src-app/features/tools/<tool>/features/docs/reference.ts. Those modules import as the app
 * does, by aliases (app-module.ts).
 */
import type { DocLanguage } from '../../src-shared/typescript/docs/address';
import type { DrawingWords, DrawnOp } from '../../src-shared/typescript/docs/drawing';
import type { NodesReference } from '../../src-shared/typescript/docs/nodes-reference';
import type { Tool } from '../../src-shared/typescript/domain/tools';
import { appModule } from './app-module';

export interface PictureFile {
  src: string;
  width: number;
  height: number;
}

interface WordsModule {
  wordsReference: (language: DocLanguage, picture: PictureFile) => NodesReference;
}

interface BitsmixerModule {
  bitsmixerReference: (
    language: DocLanguage,
    tools: { opOf: (id: string) => DrawnOp; words: DrawingWords }
  ) => NodesReference;
}

/** A reference, and the files it was made from */
export interface MadeReference {
  reference: NodesReference;
  files: string[];
}

async function make<Module>(
  tool: Tool,
  reference: (module: Module) => NodesReference
): Promise<MadeReference> {
  const { module, files } = await appModule<Module>(
    `src-app/features/tools/${tool}/features/docs/reference.ts`
  );
  return { reference: reference(module), files };
}

export const makeWordsReference = (language: DocLanguage, picture: PictureFile) =>
  make<WordsModule>('words', module => module.wordsReference(language, picture));

/** `opOf` and `words`: the ops its examples use, as the ops' own pages draw them */
export const makeBitsmixerReference = (
  language: DocLanguage,
  tools: Parameters<BitsmixerModule['bitsmixerReference']>[1]
) => make<BitsmixerModule>('bitsmixer', module => module.bitsmixerReference(language, tools));
