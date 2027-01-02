/**
 * What must hold for the documentation as a whole: every public op and every other node has its
 * page, its description and what else it needs, every shortcut its row, no two pages have one
 * address, every link leads somewhere, and every page says something in its text form with none of
 * the markup left. Returns the problems found.
 */
import { DOC_LANGUAGES, helpTarget } from '../../src-shared/typescript/docs/address';
import {
  blocksIn,
  plainText,
  runsOf,
  type Block,
  type Inline,
} from '../../src-shared/typescript/docs/body';
import type { DocEntry, DocPage } from '../../src-shared/typescript/docs/page';
import { SHORTCUT_ROWS, shortcutsAddress } from '../../src-shared/typescript/docs/shortcuts-page';
import type { LoadedSite } from './site';
import { renderText, TEXT_WIDTH } from '../../src-shared/typescript/docs/text';
import { textColumns } from '../../src-shared/typescript/docs/text-format';
import { TOOL_ROUTES } from '../../src-shared/typescript/domain/tools';

/** The routes of the app a page may lead to, besides the documentation's own */
const APP_ROUTES = new Set<string>(['/', '/settings', ...Object.values(TOOL_ROUTES)]);

function* runParts(children: readonly Inline[]): Generator<Exclude<Inline, string>> {
  for (const child of children) {
    if (typeof child === 'string') continue;
    yield child;
    if (child.kind === 'slot' || child.kind === 'break') continue;
    yield* runParts(child.children ?? []);
  }
}

function runsOfPage(page: DocPage): Inline[][] {
  return [page.description, ...[...blocksIn(page.body)].flatMap(runsOf)];
}

/** The anchors of a page: its headings, its fields, and the rows of its lists */
function anchorsOf(body: readonly Block[]): string[] {
  return [...blocksIn(body)].flatMap(block => {
    if (block.kind === 'heading') return [block.id];
    if (block.kind === 'table') return block.rowIds ?? [];
    return block.kind === 'fields' ? block.items.map(item => item.id) : [];
  });
}

/**
 * What's wrong with the words for the errors' values: a short identifier says nothing to a reader,
 * so it needs them, and an op's own word is for a value its errors have
 */
export function errorWordProblems(
  values: LoadedSite['errorValues'],
  { slots, opSlots }: LoadedSite['errorWords']
): string[] {
  const wordless = Object.entries(values).flatMap(([op, names]) =>
    names
      .filter(name => name.length <= 3 && !opSlots[op]?.[name] && !slots[name])
      .map(name => `${op}: the error value "${name}" has no words (docs.ts, slots)`)
  );
  const unused = Object.entries(opSlots).flatMap(([op, words]) =>
    Object.keys(words)
      .filter(name => !values[op]?.includes(name))
      .map(name => `${op}: no error of it has a value "${name}" (docs.ts, opSlots)`)
  );
  return [...wordless, ...unused];
}

/**
 * What a tool's nodes miss. Each has a page with a description, an example that shows a value
 * (unless it can't: `withoutExample`), and
 * words for every port and setting; so has a sheet, which a page without nodes says itself
 */
export function nodeProblems({
  nodes,
  pages,
  documents,
}: Pick<LoadedSite, 'nodes' | 'pages' | 'documents'>): string[] {
  const problems: string[] = [];
  const pageOf = new Map(pages.map(page => [`${page.section}/${page.search.id}`, page]));
  for (const { tool, sheets } of nodes)
    for (const sheet of sheets) {
      if (!sheet.line.trim()) problems.push(`${tool}/${sheet.name}: a sheet without a line`);
      if (!sheet.groups.length && !sheet.body.length)
        problems.push(`${tool}/${sheet.name}: a sheet with nothing on its page`);
      for (const block of sheet.body)
        if (
          block.kind === 'table' &&
          block.rows.some(row => row.some(cell => !plainText(cell).trim()))
        )
          problems.push(`${tool}/${sheet.name}: a row of a table that misses its words`);
      for (const group of sheet.groups) {
        if (!group.nodes.length) problems.push(`${tool}/${group.name}: a group without nodes`);
        if (!group.line.trim()) problems.push(`${tool}/${group.name}: a group without a line`);
        for (const node of group.nodes) {
          const miss = (what: string) => problems.push(`${tool}/${node.key}: ${what}`);
          if (!pageOf.has(`${tool}/${node.key}`)) miss('a node without a page');
          if (!node.description.trim()) miss('a node without a description');
          if (!node.examples.length && !node.withoutExample) miss('a node without an example');
          for (const { name, type } of [...node.inputs, ...node.outputs, ...node.settings])
            if (!name.trim() || !type.trim()) miss(`"${name}" says nothing`);
          for (const { name, text } of node.settings)
            if (!text.trim()) miss(`the setting "${name}" has no text`);
          for (const { id, caption, drawing } of node.examples) {
            if (!caption?.trim()) miss(`the example "${id}" has no caption`);
            if (!drawing.nodes.some(({ value }) => value))
              miss(`the example "${id}" shows no value`);
            if (!documents[`${tool}/${node.key}#${id}`]) miss(`the example "${id}" opens nothing`);
          }
        }
      }
    }
  return problems;
}

/** The shortcuts without a row on their page, and the rows that don't say what theirs does */
export function shortcutProblems({ pages, language }: Pick<LoadedSite, 'pages' | 'language'>) {
  const page = pages.find(({ address }) => address === shortcutsAddress(language));
  const rows = new Map(
    [...blocksIn(page?.body ?? [])].flatMap(block =>
      block.kind === 'table'
        ? (block.rowIds ?? []).map((id, i) => [id, block.rows[i]] as const)
        : []
    )
  );
  return [...SHORTCUT_ROWS].flatMap(([id, row]) => {
    const cells = rows.get(row);
    if (!cells) return [`${id}: a shortcut without a row`];
    return plainText(cells[0]).trim() ? [] : [`${id}: a row that misses its words`];
  });
}

/** The drawn wires of a page that start or end on no port of their node */
export function looseWires(body: readonly Block[]): string[] {
  return [...blocksIn(body)].flatMap(block => {
    if (block.kind !== 'component' || !('drawing' in block.data)) return [];
    const { nodes, wires } = block.data.drawing;
    const ports = (id: string, side: 'inputs' | 'outputs') => {
      const node = nodes.find(n => n.id === id);
      // A value's node has one port, which isn't listed
      if (!node || node.kind === 'input' || node.kind === 'result') return null;
      return [...node[side], ...(side === 'inputs' ? node.params : [])].map(port => port.id);
    };
    return wires.flatMap(({ from, to }) => [
      ...(ports(from.node, 'outputs')?.includes(from.port) === false ? [from.port] : []),
      ...(ports(to.node, 'inputs')?.includes(to.port) === false ? [to.port] : []),
    ]);
  });
}

/**
 * A guide's picture without a scene can't be taken again, and a scene without a page is of no use.
 * `shown`: the pictures the pages show. `scenes`: each one's document, by its picture
 */
export function pictureProblems(
  shown: readonly string[],
  scenes: Readonly<Record<string, string | undefined>>
): string[] {
  const pictures = new Set(shown);
  return [
    ...[...pictures]
      .filter(picture => !(picture in scenes))
      .map(picture => `${picture}: a picture without a scene (scripts/docs/pictures/scenes.mjs)`),
    ...Object.entries(scenes).flatMap(([picture, document]) => [
      ...(pictures.has(picture) ? [] : [`${picture}: a scene whose picture no page shows`]),
      ...(document ? [] : [`${picture}: a scene without a document (scripts/docs/pictures)`]),
    ]),
  ];
}

const entriesIn = (entries: readonly DocEntry[]): DocEntry[] =>
  entries.flatMap(entry => [entry, ...entriesIn(entry.entries ?? [])]);

/** Why a link leads nowhere, or null */
function linkProblem(
  href: string,
  from: string,
  anchors: ReadonlyMap<string, ReadonlySet<string>>
): string | null {
  if (/^https:\/\//.test(href)) return null;
  const [path, anchor] = href.startsWith('#') ? [from, href.slice(1)] : href.split('#');
  if (!path.startsWith('/')) return `"${href}" is neither https:// nor an address of the app`;
  // What headings those pages have is only known once the app draws them
  const unknown = anchor === undefined ? null : `${path} is the app's own: link to it without "#"`;
  if (APP_ROUTES.has(path)) return unknown;
  if (path !== '/help' && !path.startsWith('/help/')) return `there is nothing at ${path}`;
  const target = helpTarget(path);
  if (target.kind === 'app') return unknown;
  if (target.kind === 'moved') return `${path} is the old address of ${target.address}`;
  const page = anchors.get(target.address);
  if (!page) return `there is no page at ${path}`;
  return !anchor || page.has(anchor) ? null : `${path} has no heading "${anchor}"`;
}

export function checkSite(site: LoadedSite): string[] {
  const { ops } = site;
  const problems = errorWordProblems(site.errorValues, site.errorWords);
  const anchors = new Map<string, ReadonlySet<string>>();
  for (const page of site.pages) {
    const { address } = page;
    if (anchors.has(address)) problems.push(`${address}: two pages have this address`);
    if (address.includes('.')) problems.push(`${address}: an address has no dots`);
    const own = anchorsOf(page.body);
    const twice = own.find((id, i) => own.indexOf(id) !== i);
    if (twice) problems.push(`${address}: the anchor "${twice}" is there twice`);
    anchors.set(address, new Set(own));
  }

  const ids = new Set(site.pages.flatMap(page => page.search.id ?? []));
  for (const op of ops) {
    if (!op.internal && !ids.has(op.id)) problems.push(`${op.id}: a public op without a page`);
    if (op.internal && ids.has(op.id)) problems.push(`${op.id}: an internal op with a page`);
  }

  problems.push(...nodeProblems(site), ...shortcutProblems(site));

  for (const page of site.pages)
    for (const port of looseWires(page.body))
      problems.push(`${page.address}: a drawn wire has no port "${port}" to end on`);

  const say = (page: DocPage, href: string) => {
    const problem = linkProblem(href, page.address, anchors);
    if (problem) problems.push(`${page.address}: ${problem}`);
  };
  // Those of a page somebody wrote are said at their lines
  const written = new Set(site.written.map(page => page.address));
  for (const { file, address, links } of site.written)
    for (const { href, line } of links) {
      const problem = linkProblem(href, address, anchors);
      if (problem) problems.push(`${file}:${line}: ${problem}`);
    }
  for (const page of site.pages) {
    page.trail.forEach(above => say(page, above.address));
    for (const block of blocksIn(page.body)) {
      if (block.kind === 'index') block.items.forEach(item => say(page, item.address));
      if (block.kind === 'component' && 'drawing' in block.data)
        block.data.drawing.nodes.forEach(node => node.address && say(page, node.address));
    }
    if (!written.has(page.address))
      for (const part of runsOfPage(page).flatMap(run => [...runParts(run)]))
        if (part.kind === 'link') say(page, part.href);
    problems.push(...textProblems(page).map(problem => `${page.address}: ${problem}`));
  }

  const listed = new Set(entriesIn(site.contents).map(entry => entry.address));
  for (const { address, kind } of site.pages)
    if (kind !== 'home' && !listed.has(address)) problems.push(`${address}: not in the contents`);
  for (const entry of [...entriesIn(site.contents), ...site.search]) {
    const problem = entry.address && linkProblem(entry.address, '', anchors);
    if (problem) problems.push(`the contents or the search: ${problem}`);
  }
  if (!(DOC_LANGUAGES as readonly string[]).includes(site.language))
    problems.push(`${site.language}: not a language of the documentation`);
  return problems;
}

/** The `{{name}}`s that a page shows as they are: in its code, and an example's inputs of that name */
function namesShown(page: string): Set<string> {
  const inCode = page.matchAll(/"kind":"code","children":\["\{\{(\w+)\}\}"\]/g);
  const inputs = page.matchAll(/"slot:(\w+)"/g);
  return new Set([...inCode, ...inputs].map(([, name]) => `{{${name}}}`));
}

/** What's wrong with a page's text form */
function textProblems(page: DocPage): string[] {
  const text = renderText(page);
  const problems: string[] = [];
  const [title, , ...rest] = text.split('\n');
  if (!title.trim()) problems.push('no title in its text form');
  if (!rest.join('').trim()) problems.push('nothing but a title in its text form');
  if (/\[object |undefined|\bNaN\b(?!\W*which)/.test(text) && !/NaN/.test(JSON.stringify(page)))
    problems.push('its text form has a value that isn’t text');
  const json = JSON.stringify(page);
  const shown = namesShown(json);
  const names = text.match(/\{\{\w+\}\}/g) ?? [];
  const hasTag = /<\/?[A-Z]\w+[^>]*\/?>/.test(text);
  if ((names.some(name => !shown.has(name)) || hasTag) && !/<[A-Z]/.test(JSON.stringify(page.body)))
    problems.push('its text form has markup left');
  // Words that can't be cut (an address, a command, a key) may pass the width
  const long = rest.find(
    line => textColumns(line) > TEXT_WIDTH && !line.startsWith('    ') && !/\S{41,}/.test(line)
  );
  if (long) problems.push(`a line of its text form is wider than ${TEXT_WIDTH}: "${long}"`);
  return problems;
}
