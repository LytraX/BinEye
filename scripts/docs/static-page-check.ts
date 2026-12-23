/** What a static page has to hold: every word of its page's text form (src-shared/typescript/docs/text.ts) */
import type { ComponentUse } from '../../src-shared/typescript/docs/body';
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { renderText } from '../../src-shared/typescript/docs/text';

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#x27': "'",
  '#13': ' ',
};

const decoded = (html: string) =>
  html.replace(/&(#?\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole);

/** The text in some HTML as React writes it */
export const textOf = (html: string) => decoded(html.replace(/<[^>]+>/g, ' '));

/**
 * What only the text form says: an item's number, that a value is in hex, a Mac’s keys (`keysText`; the
 * page is drawn with another system's)
 */
const OWN_WORDS = [/^\s*\d+\. /gm, /\(hex\)/g, /\([^()]*\son\s+macOS\)/g];

/** The sections of the settings the page names: its text form has each after the setting's name */
function settingSections(page: DocPage): string[] {
  const sections: string[] = [];
  JSON.stringify(page, (_, value: unknown) => {
    const use = value as ComponentUse<unknown> | null;
    if (use?.name === 'Setting') sections.push(use.data.section);
    return value;
  });
  return sections;
}

const squeezed = (text: string) => text.replace(/\s+/g, '').toLowerCase();

/** The words of the page's text form that its HTML lacks */
export function missingWords(html: string, page: DocPage): string[] {
  // The text form writes out a link's address. A value in hex is in pairs on the page, so the
  // spaces don't count
  const addresses = [...html.matchAll(/ href="([^"]*)"/g)].map(([, href]) => decoded(href));
  const shown = squeezed([textOf(html), ...addresses, ...settingSections(page)].join(' '));
  const said = OWN_WORDS.reduce((rest, own) => rest.replace(own, ' '), renderText(page));
  const words = new Set(said.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return [...words].filter(word => !shown.includes(word));
}
