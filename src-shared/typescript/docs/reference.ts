/**
 * A tool's reference: the pages made from what the tool has, and their places in its section and in
 * the contents. `REFERENCES` in site.ts has one builder for each kind of reference.
 */
import type { Block } from './body';
import type { DocEntry, DocPage, DocSearchEntry } from './page';

export interface ToolReference {
  /** What the section's page says of it, under the guides */
  summary: Block[];
  pages: DocPage[];
  /** Its entries in the contents, after the guides' */
  entries: DocEntry[];
}

/** Where a page of the section is: the section first */
export type Trail = DocPage['trail'];

/** A page made from one of the app's lists, under *The app* */
export interface ListPage {
  page: DocPage;
  /** What the section's page says of it */
  line: string;
  /** Its rows, each found by itself */
  search: DocSearchEntry[];
}

/** Fewer characters than this before a mark can be a bare name: "HKDF (RFC 5869) with HMAC" */
const LEAST_LINE = 25;

/**
 * What a list of pages says of one: its description's first sentence, or the part of it before a
 * `:`, a `;` or a dash when that part already says what the page is about
 */
export function firstSentence(text: string): string {
  let depth = 0;
  let said = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '(') depth++;
    else if (char === ')') depth--;
    // What stands between parentheses is part of its sentence
    else if (!depth) {
      const ends = char === '.' || (':;—'.includes(char) && said >= LEAST_LINE);
      if (ends && /^(\s|$)/.test(text.slice(i + 1))) return text.slice(0, i).trimEnd();
      said++;
    }
  }
  return text;
}
