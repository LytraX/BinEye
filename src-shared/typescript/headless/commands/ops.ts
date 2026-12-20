/**
 * `ops`: the ops, kinds of node and library chains found by the palette's search, with the nodes of
 * Words' calculator, or all of BitsMixer's, the ops by category; `--id` prints an op's or a node's reference page, kept apart from the script
 * (`reference.json`)
 */
import { CATEGORY_ORDER } from '../../tools/bitsmixer/op-spec';
import { opEntries } from '../../tools/bitsmixer/op-entries';
import {
  catalogAll,
  catalogFound,
  catalogIds,
  referencePage,
  type CatalogItem,
  type ReferencePage,
} from '../catalog';
import { nearestOnes } from '../nearest';
import { printJson } from '../output';
import { print, tell } from '../print';
import { say } from '../texts';
import type { Command, Given } from './command';
import { FORMAT } from './common';
import { EXIT } from './exit-codes';
import { rows } from './help';
import { UsageError } from './usage-error';

type ListedOp = CatalogItem;

function allByCategory(): ListedOp[] {
  const all = catalogAll();
  const ops = all.filter(item => item.kind === 'op');
  return [
    ...CATEGORY_ORDER.flatMap(category => ops.filter(op => op.category === category)),
    ...all.filter(item => item.kind !== 'op'),
  ];
}

function listText(ops: readonly ListedOp[], byCategory: boolean): string {
  const named = ({ tool, name }: ListedOp) =>
    tool === 'words' ? say('cli.ops.ofWords', { name }) : name;
  const lines = (some: readonly ListedOp[]) =>
    rows(some.map(op => [op.id, `${named(op)}. ${op.line}`]));
  if (!byCategory) return `${lines(ops).join('\n')}\n`;
  const sections = [
    ...CATEGORY_ORDER.map(category => ({
      title: say(`tools.bitsmixer.picker.categories.${category}`),
      some: ops.filter(op => op.kind === 'op' && op.category === category),
    })),
    { title: say('cli.ops.nodes'), some: ops.filter(op => op.kind === 'node') },
    { title: say('cli.ops.chains'), some: ops.filter(op => op.kind === 'chain') },
  ]
    .filter(({ some }) => some.length)
    .map(({ title, some }) => [title, ...lines(some)].join('\n'));
  return `${sections.join('\n\n')}\n`;
}

function list(words: readonly string[], json: boolean): number {
  const ops = words.length ? catalogFound(words.join(' ')) : allByCategory();
  if (json) print(`${printJson({ version: 1, ops })}\n`);
  else if (ops.length) print(listText(ops, !words.length));
  if (!ops.length) {
    if (!json) tell(say('cli.ops.noneFound', { words: words.join(' ') }));
    return EXIT.incomplete;
  }
  return EXIT.done;
}

function page(id: string, json: boolean): number {
  const ops = new Map(
    opEntries()
      .filter(e => !e.searchOnly)
      .map(e => [e.spec.id.toLowerCase(), e])
  );
  const op = ops.get(id.toLowerCase());
  const nodePage = op ? null : referencePage(id);
  if (nodePage) return printPage(nodePage, json);
  if (!op) {
    const near = nearestOnes(id, [...new Set(catalogIds())], 5);
    throw new UsageError(
      say('cli.ops.unknownId', { given: id }),
      near.length ? [say('cli.ops.nearestIds', { ids: near.join(', ') })] : [say('cli.ops.search')],
      'cli.ops.unknownId'
    );
  }
  const found = referencePage(op.spec.id);
  if (!found) throw new Error(`reference.json has no page for ${op.spec.id}`);
  return printPage(found, json);
}

function printPage(found: ReferencePage, json: boolean): number {
  if (json) {
    const { id: pageId, title, names, text } = found;
    print(
      `${printJson({ version: 1, ...(pageId ? { id: pageId } : {}), name: title, names, text })}\n`
    );
  } else print(found.text.endsWith('\n') ? found.text : `${found.text}\n`);
  return EXIT.done;
}

function run(given: Given): number {
  const json = given.values('format')[0] === 'json';
  const words = given.list('words').filter(word => word.trim() !== '');
  const [id] = given.values('id');
  if (id !== undefined) {
    if (words.length) throw new UsageError(say('cli.ops.idAndWords'), [], 'cli.ops.idAndWords');
    return page(id, json);
  }
  return list(words, json);
}

export const ops: Command = {
  name: 'ops',
  summary: 'cli.commands.ops.summary',
  arguments: [
    {
      name: 'words',
      value: 'cli.commands.ops.arguments.words.value',
      help: 'cli.commands.ops.arguments.words.help',
      optional: true,
      many: true,
    },
  ],
  options: [
    {
      name: 'id',
      value: 'cli.commands.ops.options.id.value',
      help: 'cli.commands.ops.options.id.help',
    },
    { ...FORMAT, choices: ['text', 'json'] },
  ],
  examples: [
    { line: 'ops', help: 'cli.commands.ops.examples.all' },
    { line: 'ops base64', help: 'cli.commands.ops.examples.search' },
    { line: 'ops --id hash.sha2.digest', help: 'cli.commands.ops.examples.id' },
  ],
  notes: [],
  exitCodes: ['done', 'incomplete', 'usage'],
  run: given => Promise.resolve(run(given)),
};
