import '@i18n';
import type { CalculatorSheetV2 } from '@shared/format/words';
import { nodeTitle } from '../features/calculator/node-types/node-titles';
import { parseFixture } from './format-test-utils';
import { getCalculatorNodes, useCalculatorStore } from './calculator-store';
import { useDocumentStore } from './document-store';
import { nameNode, nodeAddress } from './node-name';

const doc = useDocumentStore.getState;
const node = (id: string) => getCalculatorNodes().find(n => n.id === id);
const title = (id: string) => {
  const found = node(id);
  return found && nodeTitle(found);
};

beforeEach(() => {
  doc().load(parseFixture('edge-cases/v2-names.words.bineye'));
  useCalculatorStore.getState().setSheet('calculatorA');
});

describe('naming a node', () => {
  it('keeps the name trimmed and composed, and takes it away when it is empty', () => {
    expect(nameNode('plain', '  Cafe\u0301 ')).toBeNull();
    expect(node('plain')?.name).toBe('Caf\u00e9');
    expect(title('plain')).toBe('Caf\u00e9');
    expect(nameNode('plain', '  ')).toBeNull();
    expect(node('plain')).not.toHaveProperty('name');
    expect(title('plain')).toBe('Switch');
  });

  it('refuses a name another node has, one that is too long and one with a line break', () => {
    const before = doc().sheets;
    expect(nameNode('plain', 'Result')).toBe('Another node on this sheet is named “Result”.');
    // An operation's name and a later build's count too
    expect(nameNode('plain', 'Sum')).toContain('Sum');
    expect(nameNode('plain', 'Speed')).toContain('Speed');
    expect(nameNode('plain', 'x'.repeat(65))).toContain('64');
    expect(nameNode('plain', 'a\nb')).not.toBeNull();
    expect(doc().sheets).toBe(before);
    expect(nameNode('plain', 'result')).toBeNull();
    expect(nameNode('key', '🔑'.repeat(64))).toBeNull();
  });

  it('checks only a changed name: a document’s twin, or a broken one, is confirmed as it is', () => {
    const before = doc().sheets;
    expect(nameNode('twin1', 'Result')).toBeNull();
    expect(nameNode('broken', node('broken')?.name ?? '')).toBeNull();
    expect(doc().sheets).toBe(before);
  });

  it('names no operation and no Number Link', () => {
    const before = doc().sheets;
    expect(nameNode('add', 'Total')).toBeNull();
    expect(nameNode('link', 'Total')).toBeNull();
    expect(doc().sheets).toBe(before);
    expect(title('add')).toBe('ADD');
  });
});

it('a linked Number loses its name, as a Link is called what its sheet is', () => {
  doc().linkNumberNode('calculatorA', 'key', 'numberA');
  expect(node('key')).toMatchObject({ refId: 'numberA', converters: ['A16'] });
  expect(node('key')).not.toHaveProperty('name');
});

it('a node’s address is its sheet’s id and its own', () => {
  expect(nodeAddress('on')).toBe('calculatorA/on');
});

it('a name changes nothing else of the sheet', () => {
  const before = doc().sheets.calculatorA as CalculatorSheetV2;
  nameNode('plain', 'Enable');
  const after = doc().sheets.calculatorA as CalculatorSheetV2;
  expect(after.edges).toBe(before.edges);
  expect(after.nodes.filter((n, i) => n !== before.nodes[i]).map(n => n.id)).toEqual(['plain']);
});
