/**
 * Reads everything the documentation is made of and builds it: the ops by their own loader
 * (scripts/bitsmixer/lib/ops.mjs), the guides (docs/<language>/guides), the install notes
 * (docs/<language>/setup) and the app's texts.
 */
import fs from 'node:fs';
import path from 'node:path';
import { loadEngineTexts, loadOps, REPO } from '../bitsmixer/lib/ops.mjs';
import {
  DOC_LANGUAGES,
  INSTALL_PAGES,
  type DocLanguage,
  type InstallPage,
} from '../../src-shared/typescript/docs/address';
import type { DocSource } from '../../src-shared/typescript/docs/components';
import {
  opCard,
  opExample,
  opLink,
  type DocOp,
  type OpPageTools,
} from '../../src-shared/typescript/docs/op-page';
import { exampleDocument } from '../../src-shared/typescript/docs/example-document';
import { isSection } from '../../src-shared/typescript/docs/sections';
import {
  buildSite,
  type DocSite,
  type Guide,
  type WrittenPage,
} from '../../src-shared/typescript/docs/site';
import type { ManifestDoc } from '../../src-shared/typescript/format/bitsmixer/schema';
import type { AppTexts, DocsPageTexts } from '../../src-shared/typescript/docs/texts';
import {
  CATEGORY_ORDER,
  opExamplesSchema,
  type OpSpec,
  type OpTexts,
} from '../../src-shared/typescript/tools/bitsmixer/op-spec';
import { formatSize } from '../../src-app/features/tools/bitsmixer/utils/format';
import docsEn from '../../src-app/i18n/languages/en/docs';
import bitsmixerEn from '../../src-app/i18n/languages/en/tools/bitsmixer';
import { PageError, readGuide, readNote } from './markdown';

const TEXTS: Record<DocLanguage, { page: DocsPageTexts; app: AppTexts }> = {
  en: {
    page: docsEn.page,
    app: {
      categories: bitsmixerEn.picker.categories,
      categoryHints: bitsmixerEn.picker.categoryHints,
      types: bitsmixerEn.types as unknown as Record<string, string>,
      listOf: bitsmixerEn.types.listOf,
      plural: bitsmixerEn.types.plural,
    },
  },
};

const slash = (file: string) => file.split(path.sep).join('/');

export interface LoadedSite extends DocSite {
  /** Every op, the internal ones too */
  ops: OpSpec[];
  /** The readable names of the errors' values */
  slots: Record<string, string>;
  /** Each example as a BitsMixer document, by the name its page opens it with */
  documents: Record<string, ManifestDoc>;
  /** The files the pages are read from, for the dev server to watch */
  files: string[];
}

/** How a picture's place in a page's data names its file until the bundler gives its address */
export const PICTURE_MARK = 'picture:';

/** A PNG's size, from its header */
function pngSize(file: string): { width: number; height: number } {
  const head = fs.readFileSync(file).subarray(0, 24);
  if (head.toString('latin1', 1, 4) !== 'PNG') throw new Error(`${slash(file)} isn't a PNG`);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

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

/** What the components of the page `file` name */
function sourceOf(file: string, tools: OpPageTools, files: string[]): DocSource {
  const opOf = (id: string): DocOp => {
    const op = tools.ops.get(id);
    if (!op || op.spec.internal) throw new Error(`there is no op "${id}"`);
    return op;
  };
  return {
    opLink: id => opLink(opOf(id), tools.language),
    opCard: id => opCard(opOf(id), tools),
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
      return { src: PICTURE_MARK + slash(picture), ...pngSize(picture) };
    },
  };
}

async function readGuides(dir: string, tools: OpPageTools, files: string[]): Promise<Guide[]> {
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
    const guide = await readGuide(shown, text, sourceOf(file, tools, files));
    guides.push({ ...guide, section, name: page });
  }
  return guides;
}

function readDocuments(tools: OpPageTools): Record<string, ManifestDoc> {
  const specOf = (id: string): OpSpec => {
    const op = tools.ops.get(id);
    if (!op) throw new Error(`there is no op "${id}"`);
    return op.spec;
  };
  return Object.fromEntries(
    [...tools.ops.values()].flatMap(op =>
      op.examples.map(example => {
        const { open, drawing } = opExample(op, example, tools);
        return [open, exampleDocument(op.texts.title, example, drawing, specOf)];
      })
    )
  );
}

export async function loadSite(language: DocLanguage = DOC_LANGUAGES[0]): Promise<LoadedSite> {
  const files: string[] = [];
  const { page: texts, app } = TEXTS[language];
  const tools: OpPageTools = {
    language,
    texts,
    app,
    ops: readOps(files),
    engineErrors: loadEngineTexts().errors,
    formatSize,
  };
  const docs = path.join(REPO, 'docs', language);
  const notes = await Promise.all(
    INSTALL_PAGES.map(async (name): Promise<[InstallPage, WrittenPage]> => {
      const file = path.join(docs, 'setup', `${name}-install.md`);
      files.push(file);
      const shown = slash(path.relative(REPO, file));
      return [
        name,
        await readNote(shown, fs.readFileSync(file, 'utf8'), sourceOf(file, tools, files)),
      ];
    })
  );
  const site = buildSite({
    ...tools,
    categoryOrder: CATEGORY_ORDER,
    guides: await readGuides(path.join(docs, 'guides'), tools, files),
    installNotes: Object.fromEntries(notes) as Record<InstallPage, WrittenPage>,
  });
  return {
    ...site,
    ops: [...tools.ops.values()].map(op => op.spec),
    slots: texts.slots,
    documents: readDocuments(tools),
    files,
  };
}
