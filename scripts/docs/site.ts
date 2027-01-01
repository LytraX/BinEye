/**
 * Reads everything the documentation is made of and builds it: the ops by their own loader
 * (scripts/bitsmixer/lib/ops.mjs), the tools' nodes by each tool's own list (node-references.ts), the
 * guides (docs/<language>/guides), the install notes (docs/<language>/setup) and the app's texts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadEngineTexts, loadOps, REPO } from '../bitsmixer/lib/ops.mjs';
import { bitsmixer } from '../bitsmixer/vite-plugin-bitsmixer.mjs';
import { PICTURE_SCALE } from './pictures/files.mjs';
import {
  DOC_LANGUAGES,
  guideAddress,
  INSTALL_PAGES,
  installAddress,
  type DocLanguage,
  type InstallPage,
} from '../../src-shared/typescript/docs/address';
import type { DocSource } from '../../src-shared/typescript/docs/components';
import {
  drawingWords,
  opCard,
  opExample,
  opLink,
  opOf as drawnOpOf,
  type DocOp,
  type OpPageTools,
} from '../../src-shared/typescript/docs/op-page';
import { exampleDocument } from '../../src-shared/typescript/docs/example-document';
import {
  hasNode,
  nodeCard,
  nodeDocuments,
  type NodesReference,
} from '../../src-shared/typescript/docs/nodes-reference';
import { isSection } from '../../src-shared/typescript/docs/sections';
import {
  buildSite,
  type DocSite,
  type Guide,
  type WrittenPage,
} from '../../src-shared/typescript/docs/site';
import { settingLink } from '../../src-shared/typescript/docs/settings-page';
import {
  shortcutNamed,
  type ShortcutsTexts,
} from '../../src-shared/typescript/docs/shortcuts-page';
import type { AppTexts, DocsPageTexts } from '../../src-shared/typescript/docs/texts';
import {
  CATEGORY_ORDER,
  opExamplesSchema,
  type OpSpec,
} from '../../src-shared/typescript/tools/bitsmixer/op-spec';
import docsEn from '../../src-shared/typescript/i18n/languages/en/docs';
import shortcutsEn from '../../src-shared/typescript/i18n/languages/en/docs-shortcuts';
import bitsmixerEn from '../../src-shared/typescript/i18n/languages/en/tools/bitsmixer';
import wordsEn from '../../src-shared/typescript/i18n/languages/en/tools/words';
import { PRIVACY_POLICY_URL } from '../../src-app/features/settings/links';
import { appModule } from './app-module';
import { PageError, readGuide, readNote, type WrittenLink } from './markdown';
import { makeBitsmixerReference, makeWordsReference } from './node-references';

interface Texts {
  page: DocsPageTexts;
  app: AppTexts;
  shortcuts: ShortcutsTexts;
  /** The tools' texts; those of the app around them are loaded apart (`UI_TEXTS`) */
  tools: unknown;
}

const TEXTS: Record<DocLanguage, Texts> = {
  en: {
    page: docsEn.page,
    app: {
      categories: bitsmixerEn.picker.categories,
      categoryHints: bitsmixerEn.picker.categoryHints,
      types: bitsmixerEn.types as unknown as Record<string, string>,
      listOf: bitsmixerEn.types.listOf,
      plural: bitsmixerEn.types.plural,
      pixelFormats: bitsmixerEn.image.formats,
    },
    shortcuts: shortcutsEn,
    tools: { words: wordsEn, bitsmixer: bitsmixerEn },
  },
};

/** They import one of the app's modules, by its alias */
const UI_TEXTS: Record<DocLanguage, string> = {
  en: 'src-shared/typescript/i18n/languages/en/ui.ts',
};

const slash = (file: string) => file.split(path.sep).join('/');

export interface LoadedSite extends DocSite {
  /** Every op, the internal ones too */
  ops: OpSpec[];
  /** The names of the values each public op's errors fill in, by its id */
  errorValues: Record<string, string[]>;
  /** The words for those names */
  errorWords: Pick<DocsPageTexts, 'slots' | 'opSlots'>;
  /** The pages somebody wrote, with every link in them */
  written: { file: string; address: string; links: WrittenLink[] }[];
  /** The references of the tools that work with nodes, as their own modules make them */
  nodes: NodesReference[];
  /** Each example as a document of its tool, by the name its page opens it with */
  documents: Record<string, unknown>;
  /** The files the pages are read from, for the dev server to watch */
  files: string[];
}

/** How a picture's place in a page's data names its file until the bundler gives its address */
export const PICTURE_MARK = 'picture:';

/** What a page names to show the picture `file` */
function pictureOf(file: string) {
  return { src: PICTURE_MARK + slash(file), ...pictureSize(file) };
}

/** The size a captured PNG shows at, from its header: its pixels over the scale it was captured at */
function pictureSize(file: string): { width: number; height: number } {
  const head = fs.readFileSync(file).subarray(0, 24);
  if (head.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${slash(file)} isn't a PNG`);
  const [width, height] = [16, 20].map(at => head.readUInt32BE(at) / PICTURE_SCALE);
  if (!Number.isInteger(width) || !Number.isInteger(height))
    throw new Error(`${slash(file)} isn't a capture at scale ${PICTURE_SCALE}: its sides are odd`);
  return { width, height };
}

/** The bits sheet's page shows the picture its guide has */
const BITS_SHEET_PICTURE = 'bits-sheet.png';

function readOps(files: string[]): Map<string, DocOp> {
  const ops = loadOps().map(({ dir, rel, spec, texts }): [string, DocOp] => {
    const examplesFile = path.join(dir, 'examples.json');
    files.push(path.join(dir, 'op.json'), path.join(dir, 'texts.en.json'));
    const hasExamples = fs.existsSync(examplesFile);
    if (hasExamples) files.push(examplesFile);
    const examples = hasExamples
      ? opExamplesSchema.parse(JSON.parse(fs.readFileSync(examplesFile, 'utf8'))).examples
      : [];
    return [spec.id, { spec, texts, folder: rel, examples }];
  });
  return new Map(ops);
}

/** What every page is made with */
interface PageTools extends OpPageTools {
  screen: unknown;
  nodes: readonly NodesReference[];
}

/**
 * A node's card by the key a page names it with: `monitor.hex`, or `words/reroute` where two tools
 * have one of the name and the page isn't in the section of either
 */
function nodeNamed(name: string, section: string, { nodes, language }: PageTools) {
  const [, tool, key] = /^(?:(\w+)\/)?(.+)$/.exec(name) ?? [];
  const all = nodes.filter(of => (!tool || of.tool === tool) && hasNode(of, key));
  const found = all.length > 1 ? all.filter(of => of.tool === section) : all;
  if (!all.length) throw new Error(`there is no node "${name}"`);
  if (found.length !== 1)
    throw new Error(
      `"${name}" is a node of ${all.map(of => of.tool).join(' and ')}: write ${all[0].tool}/${name}`
    );
  return nodeCard(found[0], language, key);
}

/** What the components of the page `file` name; its folder is its section */
function sourceOf(file: string, tools: PageTools, files: string[]): DocSource {
  const section = path.basename(path.dirname(file));
  const opOf = (id: string): DocOp => {
    const op = tools.ops.get(id);
    if (!op || op.spec.internal) throw new Error(`there is no op "${id}"`);
    return op;
  };
  return {
    keyNames: tools.texts.keyNames,
    shortcut: id => shortcutNamed(id, tools.texts.keyNames),
    setting: id => settingLink(id, tools),
    opLink: id => opLink(opOf(id), tools.language),
    opCard: id => opCard(opOf(id), tools),
    nodeLink: key => nodeNamed(key, section, tools).page,
    nodeCard: key => nodeNamed(key, section, tools),
    example: (id, name) => {
      const op = opOf(id);
      const example = op.examples.find(e => e.id === name);
      if (!example) throw new Error(`${id} has no example "${name}"`);
      return opExample(op, example, tools);
    },
    picture: src => {
      const picture = path.join(path.dirname(file), src);
      if (!fs.existsSync(picture)) throw new Error(`there is no file ${src}`);
      files.push(picture);
      return pictureOf(picture);
    },
  };
}

/** The `{{name}}` places of the texts, each name once */
const valueNames = (texts: readonly string[]): string[] => [
  ...new Set(texts.flatMap(text => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name))),
];

async function readGuides(
  dir: string,
  tools: PageTools,
  files: string[],
  written: LoadedSite['written']
): Promise<Guide[]> {
  const guides: Guide[] = [];
  const found = fs.existsSync(dir)
    ? fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.mdx'))
    : [];
  for (const name of found.sort()) {
    const file = path.join(dir, name);
    const shown = slash(path.relative(REPO, file));
    const [section, page, ...deeper] = slash(name)
      .replace(/\.mdx$/, '')
      .split('/');
    if (!page || deeper.length || !isSection(section))
      throw new PageError(shown, undefined, 'a guide is in the folder of its section');
    if (!/^[a-z0-9-]+$/.test(page))
      throw new PageError(shown, undefined, 'a guide’s name is its address: a-z, 0-9 and -');
    files.push(file);
    const text = fs.readFileSync(file, 'utf8');
    const { links, ...guide } = await readGuide(shown, text, sourceOf(file, tools, files));
    guides.push({ ...guide, section, name: page });
    written.push({ file: shown, address: guideAddress(tools.language, section, page), links });
  }
  return guides;
}

function readDocuments(tools: OpPageTools): Record<string, unknown> {
  const opOf = (id: string) => {
    const op = tools.ops.get(id);
    if (!op) throw new Error(`there is no op "${id}"`);
    return op;
  };
  return Object.fromEntries(
    [...tools.ops.values()].flatMap(op =>
      op.examples.map(example => {
        const { open, drawing } = opExample(op, example, tools);
        return [open, exampleDocument(op.texts.title, example, drawing, opOf)];
      })
    )
  );
}

export async function loadSite(language: DocLanguage = DOC_LANGUAGES[0]): Promise<LoadedSite> {
  const files: string[] = [];
  const written: LoadedSite['written'] = [];
  const { page: texts, app, shortcuts, tools: toolTexts } = TEXTS[language];
  const [ui, headless] = await Promise.all([
    appModule<{ default: unknown }>(UI_TEXTS[language]),
    appModule<typeof import('../../src-shared/typescript/docs/headless-pages')>(
      'src-shared/typescript/docs/headless-pages.ts',
      [bitsmixer({ vscode: false })]
    ),
  ]);
  files.push(...ui.files, ...headless.files);
  // As the app's own keys find them
  const screen = { ui: ui.module.default, tools: toolTexts };
  const docs = path.join(REPO, 'docs', language);
  const picture = path.join(docs, 'guides', 'words', BITS_SHEET_PICTURE);
  const opTools: OpPageTools = {
    language,
    texts,
    app,
    ops: readOps(files),
    engineErrors: loadEngineTexts().errors,
  };
  const made = [
    await makeWordsReference(language, pictureOf(picture)),
    await makeBitsmixerReference(language, {
      opOf: drawnOpOf(opTools),
      words: drawingWords(opTools),
    }),
  ];
  files.push(picture, ...made.flatMap(of => of.files));
  const nodes = made.map(of => of.reference);
  const tools: PageTools = { ...opTools, nodes, screen };
  const notes = await Promise.all(
    INSTALL_PAGES.map(async (name): Promise<[InstallPage, WrittenPage]> => {
      const file = path.join(docs, 'setup', `${name}-install.md`);
      files.push(file);
      const shown = slash(path.relative(REPO, file));
      const text = fs.readFileSync(file, 'utf8');
      const { links, ...note } = await readNote(shown, text, sourceOf(file, tools, files));
      written.push({ file: shown, address: installAddress(language, name), links });
      return [name, note];
    })
  );
  const site = buildSite({
    ...tools,
    shortcuts,
    headlessPages: headless.module.headlessPages,
    privacyPolicy: PRIVACY_POLICY_URL,
    categoryOrder: CATEGORY_ORDER,
    guides: await readGuides(path.join(docs, 'guides'), tools, files, written),
    installNotes: Object.fromEntries(notes) as Record<InstallPage, WrittenPage>,
  });
  return {
    ...site,
    ops: [...tools.ops.values()].map(op => op.spec),
    errorValues: Object.fromEntries(
      [...tools.ops.values()]
        .filter(op => !op.spec.internal)
        .map(({ spec, texts: { errors } }) => [spec.id, valueNames(Object.values(errors))])
    ),
    errorWords: texts,
    written,
    nodes,
    documents: Object.assign(readDocuments(tools), ...nodes.map(nodeDocuments)),
    files,
  };
}
