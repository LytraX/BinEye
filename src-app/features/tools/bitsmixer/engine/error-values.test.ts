/**
 * An error's values come capped from the engine (a long one keeps its first 256 characters, then
 * "…(N characters)"): the page shows them as they are, not shortened or escaped again.
 */
import '@i18n';
import { errorText, registerOpTexts } from './ops';

beforeAll(() => registerOpTexts());

describe("an error's capped values", () => {
  it('reads in the error as the engine capped them', () => {
    const name = 'n'.repeat(256) + '…(52,428,800 characters)';
    const path = "$['r']['" + 'n'.repeat(248) + '…(52,428,815 characters)';
    expect(
      errorText(
        { key: 'format.xml.format.errors.xmlName', values: { text: name, path } },
        'format.xml.format'
      )
    ).toBe(`The name ${name} at ${path} isn't an XML name`);
  });

  it('leaves a short value as it is', () => {
    expect(
      errorText(
        { key: 'format.xml.format.errors.xmlName', values: { text: 'a b', path: "$['a b']" } },
        'format.xml.format'
      )
    ).toBe("The name a b at $['a b'] isn't an XML name");
  });
});

describe("an error's counts", () => {
  const fields = (count: string) =>
    errorText(
      {
        key: 'parse.csv.parse.errors.fieldCountHeader',
        values: { line: '4', count, expected: '2', headerLine: '1' },
      },
      'parse.csv.parse'
    );

  it('reads one in the singular and more in the plural', () => {
    expect(fields('1')).toBe('The row at line 4 has 1 field, and the header (line 1) has 2');
    expect(fields('3')).toBe('The row at line 4 has 3 fields, and the header (line 1) has 2');
    expect(fields('0')).toBe('The row at line 4 has 0 fields, and the header (line 1) has 2');
  });

  it('keeps a count past 2^53 as written, in the plural', () => {
    expect(fields('18446744073709551615')).toBe(
      'The row at line 4 has 18446744073709551615 fields, and the header (line 1) has 2'
    );
  });

  it('leaves a text without plural forms as it was', () => {
    expect(
      errorText(
        { key: 'list.shape.item-at.errors.outOfRange', values: { index: '5', count: '1' } },
        'list.shape.item-at'
      )
    ).toBe("There's no item 5: the list has 1 items");
  });
});
