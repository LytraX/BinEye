/** BitsMixer's reference: a page for each op, its categories and all of them */
import { CATEGORIES } from '../tools/bitsmixer/op-spec';
import { referenceAddress } from './address';
import { heading, type Block } from './body';
import { opLink, opPage, type DocOp, type OpPageTools } from './op-page';
import type { DocPage } from './page';
import { firstSentence, type ToolReference, type Trail } from './reference';
import { fill } from './texts';

export interface OpsSource extends OpPageTools {
  /** The categories in the order the app lists them */
  categoryOrder: readonly string[];
}

export function opsReference(source: OpsSource, trail: Trail): ToolReference {
  const { language, texts, app, ops } = source;
  const publicOps = [...ops.values()].filter(op => !op.spec.internal);
  const byTitle = (a: DocOp, b: DocOp) => a.texts.title.localeCompare(b.texts.title, language);
  const opsOf = (category: string) =>
    publicOps.filter(op => op.spec.category === category).sort(byTitle);
  const unordered = CATEGORIES.filter(category => !source.categoryOrder.includes(category));
  if (unordered.length) throw new Error(`no place for the categories ${unordered.join(', ')}`);
  const categories = source.categoryOrder.filter(category => opsOf(category).length);
  const categoryPath = (category: string) =>
    referenceAddress(language, 'bitsmixer', 'ops', category);

  const countWords = (count: number) =>
    fill(count === 1 ? texts.opsCountOne : texts.opsCount, { count });
  const cards: Block = {
    kind: 'index',
    look: 'cards',
    items: categories.map(category => ({
      title: app.categories[category],
      address: categoryPath(category),
      line: app.categoryHints[category],
      category,
      note: countWords(opsOf(category).length),
    })),
  };

  const reference: DocPage = {
    address: referenceAddress(language, 'bitsmixer'),
    kind: 'reference',
    section: 'bitsmixer',
    title: `${trail[0].title}: ${texts.reference.toLowerCase()}`,
    description: [texts.referenceLine],
    trail,
    search: { aliases: [], words: [] },
    body: [cards],
  };

  const categoryPages = categories.map(
    (category): DocPage => ({
      address: categoryPath(category),
      kind: 'category',
      section: 'bitsmixer',
      title: app.categories[category],
      description: [app.categoryHints[category]],
      trail: [...trail, { title: texts.reference, address: reference.address }],
      category,
      search: { aliases: [], id: category, words: [] },
      body: [
        {
          kind: 'index',
          look: 'rows',
          items: opsOf(category).map(op => ({
            ...opLink(op, language),
            line: firstSentence(op.texts.description).replace(/`/g, ''),
          })),
        },
      ],
    })
  );

  const opPages = categories.flatMap(category =>
    opsOf(category).map(op => {
      const page = opPage(op, source);
      return { ...page, trail: [...trail, ...page.trail.slice(1)] };
    })
  );

  return {
    summary: [
      heading('reference', texts.reference),
      { kind: 'paragraph', children: [texts.referenceLine] },
      cards,
    ],
    pages: [reference, ...categoryPages, ...opPages],
    entries: [
      {
        title: texts.reference,
        address: reference.address,
        entries: categories.map(category => ({
          title: app.categories[category],
          address: categoryPath(category),
          category,
          entries: opsOf(category).map(op => ({
            title: op.texts.title,
            address: opLink(op, language).address,
          })),
        })),
      },
    ],
  };
}
