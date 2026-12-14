import { parseDocument, type CalculatorSheetV2 } from '@shared/format/words';
import { readFixture } from '@shared/format/test-utils';
import { givenName, isNameable, storedName } from './node-names';
import { namesOf } from '../../../utils/names';
import type { CalculatorNode } from './nodes';

function nodes(): CalculatorNode[] {
  const result = parseDocument(readFixture('edge-cases/v2-names.words.bineye'));
  if (!result.success) throw new Error(JSON.stringify(result.error));
  return (result.document.sheets[1] as CalculatorSheetV2).nodes as CalculatorNode[];
}

it('names the inputs, the monitors and a later build’s node; not an operation or a Number Link', () => {
  expect(nodes().map(node => [node.id, isNameable(node), givenName(node)])).toEqual([
    ['key', true, 'Key (hex)'],
    ['link', false, undefined],
    ['on', true, 'Κλειδί 🔑'],
    ['add', false, undefined],
    ['twin1', true, 'Result'],
    ['twin2', true, 'Result'],
    ['broken', true, expect.stringContaining('two\nlines')],
    ['later', false, 'Speed'],
    ['plain', true, undefined],
  ]);
});

it('has one set of names for all of a sheet’s nodes, also those that no title shows', () => {
  expect(namesOf(nodes(), storedName, 'twin1')).toEqual([
    'Key (hex)',
    'A link',
    'Κλειδί 🔑',
    'Sum',
    'Result',
    expect.stringContaining('two\nlines'),
    'Speed',
  ]);
});

it('takes a blank name, or one that is no text, as none', () => {
  const [key] = nodes();
  const named = (name: unknown) => ({ ...key, name }) as CalculatorNode;
  expect([named('  '), named(5)].map(givenName)).toEqual([undefined, undefined]);
  expect(namesOf([named('  '), named(5)], storedName)).toEqual([]);
});
