/** Words' texts as the documentation's build reads them: by key, as the app's own `t` does */
import type { TranslationKey } from '@i18n';
import type { DocLanguage } from '@shared/docs/address';
import { fill } from '@shared/docs/texts';
import type { PortDescription } from '@features/node-canvas/geometry/ports';
import docsEn, { type WordsDocsTexts } from '@i18n/languages/en/docs-words';
import wordsEn from '@i18n/languages/en/tools/words';

export interface WordsTexts {
  docs: WordsDocsTexts;
  /** A text of the app; a key without one throws, so that the build says which */
  t: (key: TranslationKey, values?: PortDescription['values']) => string;
}

const TEXTS: Record<DocLanguage, { docs: WordsDocsTexts; app: unknown }> = {
  en: { docs: docsEn, app: { tools: { words: wordsEn } } },
};

export function wordsTexts(language: DocLanguage): WordsTexts {
  const { docs, app } = TEXTS[language];
  return {
    docs,
    t: (key, values) => {
      const text = key
        .split('.')
        .reduce<unknown>((at, name) => (at as Record<string, unknown> | undefined)?.[name], app);
      if (typeof text !== 'string') throw new Error(`there is no text "${key}"`);
      return values ? fill(text, values) : text;
    },
  };
}
