/** Every page of the documentation in one language, the contents and the search's index */
import { CATEGORIES } from '../tools/bitsmixer/op-spec';
import {
  APP_PAGES,
  appPageAddress,
  docAddress,
  guideAddress,
  INSTALL_PAGES,
  installAddress,
  referenceAddress,
  type DocLanguage,
  type InstallPage,
} from './address';
import { plainText, type Block, type IndexItem, type Inline } from './body';
import { opLink, opPage, type DocOp, type OpPageTools } from './op-page';
import {
  pageHeadings,
  type DocEntry,
  type DocPage,
  type DocSearchEntry,
  type DocSectionEntry,
} from './page';
import { referenceOf, SECTIONS, type SectionId } from './sections';
import { fill } from './texts';

/** A page somebody wrote, read from its file */
export interface WrittenPage {
  title: string;
  description: Inline[];
  /** Other words it's found by */
  words: string[];
  body: Block[];
}

export interface Guide extends WrittenPage {
  section: SectionId;
  /** Its file's name, the last part of its address */
  name: string;
  order: number;
}

export interface SiteSource extends OpPageTools {
  /** The categories in the order the app lists them */
  categoryOrder: readonly string[];
  guides: readonly Guide[];
  installNotes: Record<InstallPage, WrittenPage>;
}

export interface DocSite {
  language: DocLanguage;
  pages: DocPage[];
  contents: DocSectionEntry[];
  search: DocSearchEntry[];
}

/** Fewer characters than this before a mark can be a bare name: "HKDF (RFC 5869) with HMAC" */
const LEAST_LINE = 25;

/**
 * What a list of pages says of one: its description's first sentence, or the part of it before a
 * `:`, a `;` or a dash when that part already says what the op does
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

const sectionAddress = (section: SectionId, language: DocLanguage) =>
  section === 'install' ? installAddress(language) : guideAddress(language, section);

const noSearch = { aliases: [], words: [] };

export function buildSite(source: SiteSource): DocSite {
  const { language, texts, app, ops, guides, installNotes } = source;
  const publicOps = [...ops.values()].filter(op => !op.spec.internal);
  const byTitle = (a: DocOp, b: DocOp) => a.texts.title.localeCompare(b.texts.title, language);
  const opsOf = (category: string) =>
    publicOps.filter(op => op.spec.category === category).sort(byTitle);
  const unordered = CATEGORIES.filter(category => !source.categoryOrder.includes(category));
  if (unordered.length) throw new Error(`no place for the categories ${unordered.join(', ')}`);
  const categories = source.categoryOrder.filter(category => opsOf(category).length);

  const sectionTitle = (section: SectionId) => texts.sections[section].title;
  const guidesOf = (section: SectionId) =>
    guides.filter(guide => guide.section === section).sort((a, b) => a.order - b.order);
  const guidePath = (guide: Guide) => guideAddress(language, guide.section, guide.name);
  const categoryPath = (category: string) =>
    referenceAddress(language, 'bitsmixer', 'ops', category);
  const trailOf = (section: SectionId) => [
    { title: sectionTitle(section), address: sectionAddress(section, language) },
  ];

  /** The pages of the app's own that the documentation only leads to */
  const appPages = APP_PAGES.map(name => ({
    ...texts.appPages[name],
    address: appPageAddress(name),
  }));

  const home: DocPage = {
    address: docAddress(language),
    kind: 'home',
    section: null,
    title: texts.home.title,
    description: [texts.home.description],
    trail: [],
    search: noSearch,
    body: [
      {
        kind: 'index',
        look: 'cards',
        items: SECTIONS.filter(section => section !== 'install').map(section => ({
          section,
          title: sectionTitle(section),
          address: sectionAddress(section, language),
          line: texts.sections[section].line,
        })),
      },
      { kind: 'heading', level: 2, id: 'install', children: [texts.home.install] },
      {
        kind: 'index',
        look: 'rows',
        items: INSTALL_PAGES.map(name => ({
          ...texts.installPages[name],
          address: installAddress(language, name),
        })),
      },
    ],
  };

  const sectionItems = (section: SectionId): IndexItem[] => {
    switch (section) {
      case 'install':
        return INSTALL_PAGES.map(name => ({
          ...texts.installPages[name],
          address: installAddress(language, name),
        }));
      case 'app':
        return appPages;
      default:
        return [];
    }
  };

  const sectionPage = (section: SectionId): DocPage => ({
    address: sectionAddress(section, language),
    kind: 'section',
    section,
    title: sectionTitle(section),
    description: [texts.sections[section].line],
    trail: [],
    search: noSearch,
    body: [
      {
        kind: 'index',
        look: 'rows',
        items: [
          ...guidesOf(section).map(guide => ({
            title: guide.title,
            address: guidePath(guide),
            line: plainText(guide.description),
          })),
          ...sectionItems(section),
        ],
      },
      ...(referenceOf(section) === 'ops'
        ? ([
            { kind: 'heading', level: 2, id: 'reference', children: [texts.reference] },
            { kind: 'paragraph', children: [texts.referenceLine] },
            categoryCards(),
          ] satisfies Block[])
        : []),
    ],
  });

  const countWords = (count: number) =>
    fill(count === 1 ? texts.opsCountOne : texts.opsCount, { count });
  const categoryCards = (): Block => ({
    kind: 'index',
    look: 'cards',
    items: categories.map(category => ({
      title: app.categories[category],
      address: categoryPath(category),
      line: app.categoryHints[category],
      category,
      note: countWords(opsOf(category).length),
    })),
  });

  const reference: DocPage = {
    address: referenceAddress(language, 'bitsmixer'),
    kind: 'reference',
    section: 'bitsmixer',
    title: `${sectionTitle('bitsmixer')}: ${texts.reference.toLowerCase()}`,
    description: [texts.referenceLine],
    trail: trailOf('bitsmixer'),
    search: noSearch,
    body: [categoryCards()],
  };

  const referenceTrail = { title: texts.reference, address: reference.address };
  const categoryPages = categories.map((category): DocPage => {
    const items = opsOf(category);
    return {
      address: categoryPath(category),
      kind: 'category',
      section: 'bitsmixer',
      title: app.categories[category],
      description: [app.categoryHints[category]],
      trail: [...trailOf('bitsmixer'), referenceTrail],
      category,
      search: { aliases: [], id: category, words: [] },
      body: [
        {
          kind: 'index',
          look: 'rows',
          items: items.map(op => ({
            ...opLink(op, language),
            line: firstSentence(op.texts.description).replace(/`/g, ''),
          })),
        },
      ],
    };
  });

  const opPages = categories.flatMap(category =>
    opsOf(category).map(op => {
      const page = opPage(op, source);
      return { ...page, trail: [...trailOf('bitsmixer'), ...page.trail.slice(1)] };
    })
  );

  const guidePages = SECTIONS.flatMap(section =>
    guidesOf(section).map(
      (guide): DocPage => ({
        address: guidePath(guide),
        kind: 'guide',
        section,
        title: guide.title,
        description: guide.description,
        trail: trailOf(section),
        search: { aliases: [], words: guide.words },
        body: guide.body,
      })
    )
  );

  const installPages = INSTALL_PAGES.map((name): DocPage => {
    const note = installNotes[name];
    return {
      address: installAddress(language, name),
      kind: 'install',
      section: 'install',
      title: note.title,
      description: note.description,
      trail: trailOf('install'),
      search: { aliases: [texts.installPages[name].title], words: note.words },
      body: note.body,
    };
  });

  const contents = SECTIONS.map((section): DocSectionEntry => {
    const entries: DocEntry[] = guidesOf(section).map(guide => ({
      title: guide.title,
      address: guidePath(guide),
    }));
    if (section === 'install') {
      entries.push(
        ...INSTALL_PAGES.map(name => ({
          title: texts.installPages[name].title,
          address: installAddress(language, name),
        }))
      );
    }
    if (section === 'app')
      entries.push(...appPages.map(({ title, address }) => ({ title, address })));
    if (referenceOf(section) === 'ops') {
      entries.push({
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
      });
    }
    return {
      section,
      title: sectionTitle(section),
      address: sectionAddress(section, language),
      entries,
    };
  });

  const pages = [
    home,
    ...SECTIONS.map(sectionPage),
    ...installPages,
    ...guidePages,
    reference,
    ...categoryPages,
    ...opPages,
  ];
  return { language, pages, contents, search: searchIndex(pages) };
}

/** What the search looks through: every page, and the headings of those somebody wrote */
function searchIndex(pages: readonly DocPage[]): DocSearchEntry[] {
  return pages
    .filter(page => page.kind !== 'home')
    .flatMap(page => {
      const entry: DocSearchEntry = {
        title: page.title,
        address: page.address,
        place: page.trail
          .map(above => above.title)
          .filter((_, i, all) => i === 0 || i === all.length - 1)
          .join(' · '),
        ...(page.category ? { category: page.category } : {}),
        ...page.search,
      };
      if (page.kind !== 'guide' && page.kind !== 'install') return [entry];
      const headings = pageHeadings(page.body).flatMap(h => [h, ...(h.headings ?? [])]);
      return [
        entry,
        ...headings.map(({ id, text }) => ({
          title: text,
          address: `${page.address}#${id}`,
          place: page.title,
          aliases: [],
          words: [],
        })),
      ];
    });
}
