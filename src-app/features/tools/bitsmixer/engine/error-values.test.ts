/**
 * An error's values come capped from the engine (a long one keeps its first 256 characters, then
 * "…(N characters)"): the page shows them as they are, not shortened or escaped again.
 */
import '@i18n';
import { errorText, registerOpTexts } from '@shared/tools/bitsmixer/ops';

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

it("groups the digits of an image's sizes", () => {
  expect(
    errorText(
      {
        key: 'image.raw.make.errors.tooFew',
        values: { width: '640', height: '480', needed: '1228800', size: '1000000' },
      },
      'image.raw.make'
    )
  ).toBe('Needs 1,228,800 bytes, has 1,000,000');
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

describe('bytes that are not text', () => {
  const invalid = (bytes: string, count: string) =>
    errorText(
      {
        key: 'text.encoding.decode.errors.invalid',
        values: { encoding: 'UTF-8', bytes, offset: '3', count },
      },
      'text.encoding.decode'
    );

  it('are one byte or several', () => {
    expect(invalid('e9', '1')).toBe('Not valid UTF-8: the byte e9 at offset 3');
    expect(invalid('f0 9f 98', '3')).toBe('Not valid UTF-8: the 3 bytes f0 9f 98 at offset 3');
  });
});

describe("an engine limit's sizes", () => {
  const limit = (name: string, values: Record<string, string>) =>
    errorText({ key: `engine.errors.${name}`, values });

  it('read in their largest exact unit, and to the byte when none divides them', () => {
    expect(limit('limitInput', { size: '1073741824', max: '65536' })).toBe(
      'Exceeds the limit: the input is 1 GiB, and this operation takes at most 64 KiB'
    );
    expect(limit('limitInput', { size: '65537', max: '65536' })).toBe(
      'Exceeds the limit: the input is 65,537 B, and this operation takes at most 64 KiB'
    );
  });

  it('read so in every limit counted in bytes', () => {
    expect(limit('limitOutput', { budget: '4294967296' })).toContain('its budget of 4 GiB');
    expect(limit('limitSpill', { needed: '1024', budget: '2048', spillLimit: '4096' })).toBe(
      'Exceeds the limit: the 2 KiB memory budget is full and the spill on disk has reached its 4 KiB limit'
    );
    expect(limit('outOfMemory', { size: '1048576' })).toContain('refused 1 MiB');
  });

  it('read so in an op’s own limits, and rounded where the op says what it would need', () => {
    const own = (key: string, values: Record<string, string>) => errorText({ key, values });
    expect(own('image.file.decode.errors.memory', { needed: '687773855' })).toBe(
      "There isn't enough memory for this picture: it needs 656 MiB at once"
    );
    expect(own('image.qr.read.errors.memory', { needed: '1000' })).toContain('needs 1000 B');
    expect(
      own('kdf.scrypt.derive.errors.memory', { needed: '1073741824', budget: '469762048' })
    ).toContain(
      "needs 1 GiB of memory (128 × N × r), more than the run's memory budget of 448 MiB"
    );
    for (const key of [
      'text.template.fill.errors.templateSize',
      'record.tree.build.errors.treeTemplateSize',
    ])
      expect(own(key, { limit: '1048576' })).toContain('more than 1 MiB of text');
  });

  it('leaves a limit that counts items as it is', () => {
    expect(limit('limitItems', { max: '1024' })).toContain('at most 1024 items');
  });
});
