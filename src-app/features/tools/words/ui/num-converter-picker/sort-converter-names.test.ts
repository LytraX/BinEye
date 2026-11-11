import { sortConverterNames } from './sort-converter-names';

describe('sortConverterNames', () => {
  it('puts the float formats first, in the picker’s order, then the bases by base', () => {
    expect(sortConverterNames(['A16', 'E5M2', 'A2', 'BF16', 'FLOAT', 'A8'])).toEqual([
      'FLOAT',
      'BF16',
      'E5M2',
      'A2',
      'A8',
      'A16',
    ]);
  });

  it('keeps unknown names (after the float formats) and doesn’t change the list it gets', () => {
    const names = ['A10', 'X7', 'F', 'A2'];
    expect(sortConverterNames(names)).toEqual(['F', 'X7', 'A2', 'A10']);
    expect(names).toEqual(['A10', 'X7', 'F', 'A2']);
  });
});
