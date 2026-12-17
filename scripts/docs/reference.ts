/**
 * The reference pages as plain text, for a command line to carry: the static pages' reference.json,
 * and the command-line program's own copy (scripts/cli/build-script.mjs)
 */
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { renderText } from '../../src-shared/typescript/docs/text';

export interface ReferenceText {
  address: string;
  title: string;
  id?: string;
  names: readonly string[];
  text: string;
}

export function referenceTexts(pages: readonly DocPage[]): ReferenceText[] {
  return pages
    .filter(page => page.address.includes('/reference/'))
    .map(page => ({
      address: page.address,
      title: page.title,
      ...(page.search.id ? { id: page.search.id } : {}),
      names: page.search.aliases,
      text: renderText(page),
    }));
}
