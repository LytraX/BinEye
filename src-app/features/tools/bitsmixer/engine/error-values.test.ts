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
