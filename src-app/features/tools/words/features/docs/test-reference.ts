/**
 * The pages of Words' calculator as `reference.json` has them, made by the modules the program's
 * build makes them with
 */
import { wordsReference } from '@/words/features/docs/reference';
import { nodesReference } from '@shared/docs/nodes-reference';
import docs from '@shared/i18n/languages/en/docs';
import { referenceData } from '@root/scripts/docs/reference';

let made: string | null = null;

export function wordsPages(): string {
  made ??= JSON.stringify(
    referenceData(
      nodesReference(
        wordsReference('en', { src: '', width: 0, height: 0 }),
        { language: 'en', texts: docs.page },
        []
      ).pages
    )
  );
  return made;
}
