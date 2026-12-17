/**
 * `ops`: the ops found by the palette's search, or all of them by category; `--id` prints an op's
 * reference page, kept apart from the script (`reference.json`, read only here)
 */
import { CATEGORY_ORDER } from '../../tools/bitsmixer/op-spec';
import { opEntries, type OpEntry } from '../../tools/bitsmixer/op-entries';
import type { OpCategory } from '../../tools/bitsmixer/ops';
import { searchSidebarEntries } from '../../utils/sidebar-search';
import { nearestOnes } from '../nearest';
import { printJson } from '../output';
import { print, tell } from '../print';
import { say } from '../texts';
import type { Command, Given } from './command';
import { FORMAT } from './common';
import { EXIT } from './exit-codes';
import { rows } from './help';
import { UsageError } from './usage-error';

/** A page of `reference.json` (scripts/docs/reference.ts) */
interface ReferencePage {
  address: string;
  title: string;
  id: string;
  names: readonly string[];
  text: string;
}

interface ListedOp {
  id: string;
  name: string;
  category: OpCategory;
  /** What it does, in a line */
  line: string;
}

/** The first sentence: up to a full stop that ends a word, before a space */
function firstSentence(text: string): string {
  const end = /[^\s.]\.(\s|$)/.exec(text);
  return end ? text.slice(0, end.index + 2) : text;
}

const listed = ({ spec, title, description }: OpEntry): ListedOp => ({
  id: spec.id,
  name: title,
  category: spec.category,
  line: firstSentence(description),
});

/** The ops a search finds, each once: an operation's entry stands for its op */
function found(words: readonly string[]): ListedOp[] {
  const entries = opEntries();
  const own = new Map(entries.filter(e => !e.searchOnly).map(e => [e.spec.id, e]));
  const ids = searchSidebarEntries(entries, words.join(' ')).map(e => e.spec.id);
  return [...new Set(ids)].map(id => listed(own.get(id) as OpEntry));
}

function allByCategory(): ListedOp[] {
  const ops = opEntries()
    .filter(e => !e.searchOnly)
    .map(listed);
  return CATEGORY_ORDER.flatMap(category => ops.filter(op => op.category === category));
}

function listText(ops: readonly ListedOp[], byCategory: boolean): string {
  const lines = (some: readonly ListedOp[]) =>
    rows(some.map(op => [op.id, `${op.name}. ${op.line}`]));
  if (!byCategory) return `${lines(ops).join('\n')}\n`;
  const sections = CATEGORY_ORDER.map(category => ({
    category,
    some: ops.filter(op => op.category === category),
  }))
    .filter(({ some }) => some.length)
    .map(({ category, some }) =>
      [say(`tools.bitsmixer.picker.categories.${category}`), ...lines(some)].join('\n')
    );
  return `${sections.join('\n\n')}\n`;
}

function list(words: readonly string[], json: boolean): number {
  const ops = words.length ? found(words) : allByCategory();
  if (json) print(`${printJson({ version: 1, ops })}\n`);
  else if (ops.length) print(listText(ops, !words.length));
  if (!ops.length) {
    if (!json) tell(say('cli.ops.noneFound', { words: words.join(' ') }));
    return EXIT.incomplete;
  }
  return EXIT.done;
}

function referencePages(): ReferencePage[] {
  const text = bineyeHost.resource('reference.json');
  if (text === null) throw new Error('the program has no reference.json');
  return JSON.parse(text) as ReferencePage[];
}

function page(id: string, json: boolean): number {
  const ops = new Map(
    opEntries()
      .filter(e => !e.searchOnly)
      .map(e => [e.spec.id.toLowerCase(), e])
  );
  const op = ops.get(id.toLowerCase());
  if (!op) {
    const near = nearestOnes(
      id,
      [...ops.values()].map(e => e.spec.id),
      5
    );
    throw new UsageError(
      say('cli.ops.unknownId', { given: id }),
      near.length ? [say('cli.ops.nearestIds', { ids: near.join(', ') })] : [say('cli.ops.search')],
      'cli.ops.unknownId'
    );
  }
  const found = referencePages().find(p => p.id === op.spec.id);
  if (!found) throw new Error(`reference.json has no page for ${op.spec.id}`);
  if (json) {
    const { id: pageId, title, names, text } = found;
    print(`${printJson({ version: 1, id: pageId, name: title, names, text })}\n`);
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
