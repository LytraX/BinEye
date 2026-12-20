/** Every page of the documentation in one language, the contents and the search's index */
import {
  APP_PAGES,
  appPageAddress,
  docAddress,
  guideAddress,
  INSTALL_PAGES,
  installAddress,
  type DocLanguage,
  type InstallPage,
} from './address';
import { plainText, type Block, type IndexItem, type Inline } from './body';
import { nodesReference, type NodesReference } from './nodes-reference';
import { opsReference, type OpsSource } from './ops-reference';
import {
  pageHeadings,
  type DocEntry,
  type DocPage,
  type DocSearchEntry,
  type DocSectionEntry,
} from './page';
import type { ToolReference, Trail } from './reference';
import type { headlessPages } from './headless-pages';
import { referencesOf, SECTIONS, type ReferenceKind, type SectionId } from './sections';
import { settingsPage } from './settings-page';
import { shortcutsPage, type ShortcutsTexts } from './shortcuts-page';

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

export interface SiteSource extends OpsSource {
  /** The tools that describe their nodes themselves */
  nodes: readonly NodesReference[];
  guides: readonly Guide[];
  installNotes: Record<InstallPage, WrittenPage>;
  shortcuts: ShortcutsTexts;
  headlessPages: typeof headlessPages;
  /** The app's texts as its own keys find them: `ui`, `tools` */
  screen: unknown;
  privacyPolicy: string;
}

export interface DocSite {
  language: DocLanguage;
  pages: DocPage[];
  contents: DocSectionEntry[];
  search: DocSearchEntry[];
}

const sectionAddress = (section: SectionId, language: DocLanguage) =>
  section === 'install' ? installAddress(language) : guideAddress(language, section);

/** How each kind of reference is made */
const REFERENCES: Record<
  ReferenceKind,
  (source: SiteSource, section: SectionId, trail: Trail) => ToolReference
> = {
  ops: (source, _, trail) => opsReference(source, trail),
  nodes: (source, section, trail) => {
    const nodes = source.nodes.find(({ tool }) => tool === section);
    if (!nodes) throw new Error(`nothing describes the nodes of ${section}`);
    return nodesReference(nodes, source, trail);
  },
};

const noSearch = { aliases: [], words: [] };

export function buildSite(source: SiteSource): DocSite {
  const { language, texts, guides, installNotes } = source;
  const sectionTitle = (section: SectionId) => texts.sections[section].title;
  const guidesOf = (section: SectionId) =>
    guides.filter(guide => guide.section === section).sort((a, b) => a.order - b.order);
  const guidePath = (guide: Guide) => guideAddress(language, guide.section, guide.name);
  const trailOf = (section: SectionId) => [
    { title: sectionTitle(section), address: sectionAddress(section, language) },
  ];

  const references = new Map(
    SECTIONS.map(section => [
      section,
      referencesOf(section).map(kind => REFERENCES[kind](source, section, trailOf(section))),
    ])
  );

  /** The pages made from the app's lists */
  const lists = [
    shortcutsPage(language, source.shortcuts, texts.keyNames, trailOf('app')),
    settingsPage(source, trailOf('app')),
    ...source.headlessPages(language, texts.headless, trailOf('app')),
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
        return [
          ...lists.map(({ page: { title, address }, line }) => ({ title, address, line })),
          ...appPages,
        ];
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
      ...(references.get(section) ?? []).flatMap(reference => reference.summary),
    ],
  });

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
      entries.push(
        ...[...lists.map(({ page }) => page), ...appPages].map(({ title, address }) => ({
          title,
          address,
        }))
      );
    entries.push(...(references.get(section) ?? []).flatMap(reference => reference.entries));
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
    ...[...references.values()].flat().flatMap(reference => reference.pages),
    ...lists.map(({ page }) => page),
  ];
  const search = [...searchIndex(pages), ...lists.flatMap(list => list.search)];
  return { language, pages, contents, search };
}

/** What the search looks through: every page, and the headings of those somebody wrote */
function searchIndex(pages: readonly DocPage[]): DocSearchEntry[] {
  return pages
    .filter(page => page.kind !== 'home')
    .flatMap(page => {
      const entry: DocSearchEntry = {
        title: page.title,
        ...(page.symbol ? { symbol: page.symbol } : {}),
        address: page.address,
        place: page.trail
          .map(above => above.title)
          .filter((_, i, all) => i === 0 || i === all.length - 1)
          .join(' · '),
        ...(page.category ? { category: page.category } : {}),
        ...page.search,
        // A node's id is the code's own: part of it would find every node of its kind
        ...(page.kind === 'node' ? { id: undefined } : {}),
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
