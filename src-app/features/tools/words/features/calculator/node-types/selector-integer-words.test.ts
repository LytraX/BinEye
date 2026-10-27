import {
  integerWordsSelectorModel,
  IntegerWordsSelectorNode,
} from './selector-integer-words/model';
import {
  integerWordsPortId,
  integerWordsPortLabel,
  sortedSelections,
} from './selector-integer-words/ports';

function selector(selections: IntegerWordsSelectorNode['selections']): IntegerWordsSelectorNode {
  return { ...integerWordsSelectorModel.create({ x: 0, y: 0 }), selections };
}

describe('integerWordsPortLabel', () => {
  // The words of a 64-bit input (SELECTOR.md §1), and the 4-bit words of an 8-bit input
  it.each([
    [64, 0, '0–63'],
    [32, 1, '32–63'],
    [32, 0, '0–31'],
    [16, 3, '48–63'],
    [16, 2, '32–47'],
    [16, 1, '16–31'],
    [16, 0, '0–15'],
    [8, 7, '56–63'],
    [8, 0, '0–7'],
    [4, 1, '4–7'],
    [4, 0, '0–3'],
    [512, 1, '512–1023'],
  ])('a %i-bit word %i is %s', (bits, index, label) => {
    expect(integerWordsPortLabel({ bits, index })).toBe(label);
  });
});

describe('Integer Words ports', () => {
  it('one output per selected word, largest first, labelled with its bit range and anchored', () => {
    const node = selector([
      { bits: 8, index: 7 },
      { bits: 32, index: 0 },
      { bits: 8, index: 1 },
      { bits: 32, index: 1 },
      { bits: 16, index: 2 },
    ]);
    const outputs = integerWordsSelectorModel.ports(node).filter(def => def.type === 'transmitter');

    expect(outputs.map(def => [def.id, def.label])).toEqual([
      ['output-32-0', '0–31'],
      ['output-32-1', '32–63'],
      ['output-16-2', '32–47'],
      ['output-8-1', '8–15'],
      ['output-8-7', '56–63'],
    ]);
    for (const def of outputs) {
      // Each anchored to its word's marker in the words UI, at the right edge
      expect(def).toMatchObject({
        x: 1,
        positionMode: 'anchor',
        anchorId: def.id,
        anchorAlign: null,
        anchorVerticalAlign: 'center',
      });
    }
    // Until measured (and in the export) the dots are spaced evenly
    outputs.forEach((def, i) => expect(def.y).toBeCloseTo((i + 1) / 6));
  });

  it('output order is the words UI order', () => {
    const selections = [
      { bits: 8, index: 3 },
      { bits: 64, index: 0 },
      { bits: 8, index: 0 },
    ];
    expect(sortedSelections(selections).map(integerWordsPortId)).toEqual([
      'output-64-0',
      'output-8-0',
      'output-8-3',
    ]);
  });
});
