/**
 * The library's folders as the build finds them: the cards' texts and their pictures' addresses with
 * the start screen, each document in a file of its own, read when it's opened.
 * Jest maps this module to scripts/jest/examples-library.ts (no `import.meta.glob` there); VS Code's
 * page, which has no start screen, gets none of it (vite.config.ts).
 */
import { listExamples, type ExampleInfo, type ExampleTexts } from './examples';

export const examples = listExamples({
  infos: import.meta.glob<ExampleInfo>('./library/*/example.json', {
    eager: true,
    import: 'default',
  }),
  texts: import.meta.glob<ExampleTexts>('./library/*/texts.en.json', {
    eager: true,
    import: 'default',
  }),
  pictures: import.meta.glob<string>('./library/*/picture*.png', {
    eager: true,
    import: 'default',
    query: '?url',
  }),
  documents: import.meta.glob<unknown>('./library/*/document.json', { import: 'default' }),
});
