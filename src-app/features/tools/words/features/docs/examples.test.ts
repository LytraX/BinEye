/**
 * Every example of the calculator's pages gives what it says, computed by the app: its document
 * opens as the page's button opens it, and each monitor has the expected value, width, sign and
 * float. That every entry of the sidebar has an example is the type of `EXAMPLES`.
 */
import { parseDocument } from '@shared/format/words';
import { closeDocument, openExampleDocument } from '@/words/stores/sheet-actions';
import { useDocumentStore } from '@/words/stores/document-store';
import { selectSheetValues } from '@/words/features/calculator/hooks/sheet-values';
import { definitionOf } from '@/words/features/calculator/node-types/registry';
import { paletteEntries } from '@/words/features/calculator/node-types/palette';
import {
  numberMonitorRows,
  numberMonitorRowText,
} from '@shared/tools/words/node-types/monitor-number/number-monitor-rows';
import { resultId, sourceId } from './example-graph';
import { EXAMPLES, type NodeExample, type Word } from './examples';
import { wordsReference } from './reference';

const reference = wordsReference('en', { src: 'picture.png', width: 1, height: 1 });
const nodes = reference.sheets.flatMap(({ groups }) => groups.flatMap(group => group.nodes));

const cases = nodes.flatMap(node => {
  const examples: readonly NodeExample[] = EXAMPLES[node.key as keyof typeof EXAMPLES];
  return examples.map((example, i) => ({
    name: `${node.key}#${example.id}`,
    example,
    made: node.examples[i],
  }));
});

/** A value's bits, width and sign: a wire has the bits, whatever sign they're read with */
const seen = ({ value, bits, signed }: Pick<Word, 'value' | 'bits' | 'signed'>) => ({
  bits,
  signed,
  value: BigInt.asUintN(bits, value),
});

/** A float as the app writes it */
function floatText({ value, bits, float }: Word): string {
  const [, row] = numberMonitorRows(['FLOAT'], false);
  return numberMonitorRowText(row, value, bits, float?.format).value;
}

function open(document: unknown) {
  // As the page has it: JSON
  const parsed = parseDocument(JSON.parse(JSON.stringify(document)));
  if (!parsed.success) throw new Error(JSON.stringify(parsed.error));
  openExampleDocument(parsed.document);
  const [sheet] = parsed.document.sheets;
  const values = selectSheetValues(useDocumentStore.getState(), sheet.id);
  const nodeOf = (id: string) => {
    const node = values.nodes.find(n => n.id === id);
    if (!node) throw new Error(`no node ${id}`);
    return node;
  };
  return {
    ...values,
    sheet,
    nodeOf,
    valueOf: (id: string) => {
      const value = values.nodeValues.get(id);
      if (!value) throw new Error(`${id} has no value`);
      return value;
    },
    /** What *Copy All Values* writes of a node */
    textOf: (id: string) => {
      const value = values.nodeValues.get(id) ?? null;
      return definitionOf(nodeOf(id))?.copyText?.(nodeOf(id), value, undefined) ?? '';
    },
  };
}

afterEach(closeDocument);

it('there is a page for every entry of the sidebar, in its order', () => {
  expect(nodes.map(node => node.key)).toEqual(paletteEntries().map(entry => entry.key));
  expect(Object.keys(EXAMPLES).sort()).toEqual(nodes.map(node => node.key).sort());
});

it.each(cases)('$name', ({ example, made }) => {
  const sheet = open(made.document);
  expect([...sheet.invalidPorts]).toEqual([]);
  const { inputs = {}, results = {}, holds, shows } = example;

  for (const [port, word] of Object.entries(inputs)) {
    expect([port, seen(sheet.valueOf(sourceId(port)))]).toEqual([port, seen(word)]);
    if (word.float) expect([port, floatText(word)]).toEqual([port, word.float.text]);
  }
  for (const [port, word] of Object.entries(results)) {
    const id = resultId(port);
    expect([port, seen(sheet.valueOf(id))]).toEqual([port, seen(word)]);
    const [decimal, ...formats] = sheet.textOf(id).split('\n');
    if (word.float) {
      expect(sheet.valueOf(id).float ?? word.float.format).toBe(word.float.format);
      expect([port, formats.map(row => row.replace(/^.*?: /, ''))]).toEqual([
        port,
        [word.float.text],
      ]);
    } else {
      // The monitor reads it with the sign the example gives it
      expect([port, decimal.replace(/^.*?: /, '')]).toEqual([port, String(word.value)]);
    }
  }
  if (holds) expect(Object.values(results)).toEqual([holds]);
  if (shows && 'text' in shows) expect(sheet.textOf('node')).toBe(shows.text);
  if (shows && 'value' in shows) expect(seen(sheet.valueOf('node'))).toEqual(seen(shows.value));
  // Every input and output that the example names has its wire, and nothing is on another
  expect(sheet.edges).toHaveLength(Object.keys(inputs).length + Object.keys(results).length);
  const places = sheet.nodes.map(({ x, y }) => `${x},${y}`);
  expect(new Set(places).size).toBe(sheet.nodes.length);
});
