import {
  integerWordsPorts,
  integerWordsSelectorModel,
  IntegerWordsSelectorNode,
} from './selector-integer-words/model';
import {
  integerWordsPortDescription,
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

describe('Integer Words port descriptions', () => {
  const key = (name: string) => `tools.words.nodes.integerWords.${name}`;

  // SELECTOR.md §1: Hi/Lo for the two halves of the input, else Byte n / Word n
  it.each([
    [32, 1, 64, key('hi'), { range: '32–63' }],
    [32, 0, 64, key('lo'), { range: '0–31' }],
    [8, 1, 16, key('hi'), { range: '8–15' }],
    [16, 2, 64, key('word'), { index: 3, range: '32–47' }],
    [8, 7, 64, key('byte'), { index: 8, range: '56–63' }],
    [32, 1, 128, key('word'), { index: 2, range: '32–63' }],
    [64, 0, 64, key('word'), { index: 1, range: '0–63' }],
    // A word past a narrower input's width is no half, even at the half's size
    [16, 3, 32, key('word'), { index: 4, range: '48–63' }],
    [4, 1, 8, key('hi'), { range: '4–7' }],
    // Without an input there are no halves
    [32, 1, undefined, key('word'), { index: 2, range: '32–63' }],
    [8, 0, undefined, key('byte'), { index: 1, range: '0–7' }],
  ])('a %i-bit word %i of a %p-bit input', (bits, index, inputBits, descriptionKey, values) => {
    expect(integerWordsPortDescription({ bits, index }, inputBits)).toEqual({
      key: descriptionKey,
      values,
    });
  });

  it('the ports carry them; with the input width, the halves are Hi and Lo', () => {
    const node = selector([
      { bits: 32, index: 1 },
      { bits: 8, index: 0 },
    ]);
    const descriptions = (inputBits?: number) =>
      integerWordsPorts(node, inputBits)
        .filter(def => def.type === 'transmitter')
        .map(def => def.description?.key);
    expect(descriptions(64)).toEqual([key('hi'), key('byte')]);
    expect(descriptions()).toEqual([key('word'), key('byte')]);
    expect(integerWordsSelectorModel.ports(node)).toEqual(integerWordsPorts(node));
  });
});
