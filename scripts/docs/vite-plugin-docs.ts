/**
 * The documentation's part of the app's build (docs/en/architecture/DOCS.md): virtual modules made
 * from the ops' files, Words' nodes, the guides and the install notes.
 *
 * - `virtual:bineye-docs`: the contents, and for each page how to load it. Pages are grouped, an
 *   op category, a group of Words' nodes, the guides or the install notes in one chunk, which loads
 *   when one of them opens.
 * - `virtual:bineye-docs/search`: the search's index, which loads at the first use.
 * - `virtual:bineye-docs/examples`: the examples as documents of their tools, for the first one
 *   opened.
 *
 * A problem in a page stops the build. VS Code's build has no example with a private key
 * (without-private-keys.ts).
 */
import path from 'node:path';
import type { Plugin } from 'vite';
import type { Block, Inline } from '../../src-shared/typescript/docs/body';
import type { DocPage } from '../../src-shared/typescript/docs/page';
import { REPO } from '../bitsmixer/lib/ops.mjs';
import { checkSite } from './check-site';
import { loadSite, PICTURE_MARK, type LoadedSite } from './site';
import { withoutPrivateKeys } from './without-private-keys';
import docsEn from '../../src-app/i18n/languages/en/docs';
import { homepage } from '../../src-vscode/package.json';

const ROOT_ID = 'virtual:bineye-docs';
const PAGES_ID = `${ROOT_ID}/pages/`;
const SEARCH_ID = `${ROOT_ID}/search`;
const EXAMPLES_ID = `${ROOT_ID}/examples`;

const REFERENCE = '/reference/';

/** The chunk a page is in: a category's page and its ops' or nodes' are in one, named by its address */
function groupOf({ kind, address, trail }: DocPage): string {
  if (kind === 'guide' || kind === 'install' || kind === 'list') return kind;
  const category = kind === 'category' ? address : trail.at(-1)?.address;
  if (!category || !['category', 'op', 'node'].includes(kind)) return 'index';
  return category.slice(category.indexOf(REFERENCE) + REFERENCE.length);
}

/** A group's pages as a module; a picture's place is taken by its import, which has its address */
function pagesModule(pages: readonly DocPage[]): string {
  const imports: string[] = [];
  const body = JSON.stringify(Object.fromEntries(pages.map(page => [page.address, page]))).replace(
    new RegExp(`"${PICTURE_MARK}([^"]+)"`, 'g'),
    (_, file: string) => {
      const name = `picture${imports.length}`;
      imports.push(`import ${name} from ${JSON.stringify(`${file}?url`)};`);
      return name;
    }
  );
  return [...imports, `export default ${body};`, ''].join('\n');
}

/** In VS Code, in place of an example it doesn't have */
function exampleElsewhere(address: string): Block {
  const { exampleWithKey, exampleOnWeb } = docsEn.page.op;
  const link: Inline = {
    kind: 'link',
    href: `${homepage}${address}#examples`,
    children: [exampleOnWeb],
  };
  return { kind: 'paragraph', children: [`${exampleWithKey} `, link, '.'] };
}

export function docs({ vscode }: { vscode: boolean }): Plugin {
  let site: Promise<LoadedSite> | null = null;
  /** What the pages were last made from, besides the folders that are all theirs */
  let files: ReadonlySet<string> = new Set();
  let building = false;
  const isOurs = (id: string) =>
    [ROOT_ID, SEARCH_ID, EXAMPLES_ID].includes(id) || id.startsWith(PAGES_ID);
  return {
    name: 'bineye-docs',
    enforce: 'pre',
    configResolved(config) {
      building = config.command === 'build';
    },
    configureServer(server) {
      // A file of the pages that changes, or a new guide: everything is read again at the next load
      const again = (file: string) => {
        const at = path.relative(REPO, file).split(path.sep).join('/');
        const own = /^(docs\/\w+\/(guides|setup)|src-shared\/ops)\//.test(at);
        if (!own && !files.has(path.resolve(file))) return;
        site = null;
        const graph = server.moduleGraph;
        const modules = [...graph.idToModuleMap].filter(([id]) => isOurs(id.replace('\0', '')));
        for (const [, module] of modules) graph.invalidateModule(module);
        if (modules.length && at.startsWith('docs/')) server.ws.send({ type: 'full-reload' });
      };
      server.watcher.add(path.join(REPO, 'docs', '*', 'guides'));
      for (const event of ['add', 'change', 'unlink'] as const) server.watcher.on(event, again);
    },
    resolveId(id) {
      return isOurs(id) ? `\0${id}` : null;
    },
    async load(id) {
      if (!id.startsWith(`\0${ROOT_ID}`)) return null;
      if (!site) {
        site = loadSite().then(read =>
          vscode ? withoutPrivateKeys(read, exampleElsewhere) : read
        );
        const loaded = await site;
        files = new Set(loaded.files);
        const problems = checkSite(loaded);
        const words = `the documentation:\n${problems.join('\n')}`;
        if (problems.length && building) this.error(words);
        if (problems.length) this.warn(words);
      }
      const { pages, contents, search, documents } = await site;
      const groups = new Map<string, DocPage[]>();
      for (const page of pages) {
        const group = groupOf(page);
        groups.set(group, [...(groups.get(group) ?? []), page]);
      }
      const own = id.slice(1);
      if (own === SEARCH_ID) return `export default ${JSON.stringify(search)};\n`;
      if (own === EXAMPLES_ID) return `export default ${JSON.stringify(documents)};\n`;
      if (own.startsWith(PAGES_ID))
        return pagesModule(groups.get(own.slice(PAGES_ID.length)) ?? []);
      return [
        `export const contents = ${JSON.stringify(contents)};`,
        `export const groups = ${JSON.stringify(
          Object.fromEntries([...groups].map(([group, of]) => [group, of.map(p => p.address)]))
        )};`,
        'export const loadGroup = {',
        ...[...groups.keys()].map(
          group => `  ${JSON.stringify(group)}: () => import(${JSON.stringify(PAGES_ID + group)}),`
        ),
        '};',
        '',
      ].join('\n');
    },
  };
}
