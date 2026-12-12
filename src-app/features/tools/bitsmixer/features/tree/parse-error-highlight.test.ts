/** The byte a parser's error marks in the hex and text monitors (parse-error-highlight.ts) */
import { errorByteOf } from './parse-error-highlight';

const syntax = (values: Record<string, string>, node?: string) => ({
  key: 'ops.parse.yaml.parse.errors.syntax',
  values,
  ...(node ? { node } : {}),
});

describe("a parser's error byte", () => {
  it('Parse JSON, Parse YAML, Parse TOML and Parse XML: the offset of their own error', () => {
    const e = syntax({ line: '3', column: '5', offset: '27' });
    expect(errorByteOf('parse.json.parse', 'p', e)).toBe(27);
    expect(errorByteOf('parse.yaml.parse', 'p', e)).toBe(27);
    expect(errorByteOf('parse.toml.parse', 'p', e)).toBe(27);
    expect(errorByteOf('parse.xml.parse', 'p', e)).toBe(27);
    expect(errorByteOf('parse.yaml.parse', 'p', syntax({ offset: '0' }, 'p'))).toBe(0);
  });

  it('the charcode and escape ops: the offset of a refused code or escape', () => {
    const e = {
      key: 'ops.encode.string.unescape.errors.unknownEscape',
      values: { offset: '3', escape: '\\q' },
    };
    expect(errorByteOf('encode.string.unescape', 'u', e)).toBe(3);
    expect(errorByteOf('encode.charcode.decode', 'u', e)).toBe(3);
    expect(errorByteOf('encode.unicode.unescape', 'u', e)).toBe(3);
    expect(errorByteOf('encode.url.decode', 'u', e)).toBeNull();
  });

  it('the normalising ops: the offset of bytes that are not UTF-8', () => {
    const e = { key: 'ops.text.unicode.normalize.errors.badUtf8', values: { offset: '2' } };
    expect(errorByteOf('text.unicode.normalize', 'n', e)).toBe(2);
    expect(errorByteOf('text.unicode.remove-diacritics', 'n', e)).toBe(2);
    expect(errorByteOf('text.case.change', 'n', e)).toBeNull();
  });

  it('Change IP format and MIME header decode: the offset of a refused address or word', () => {
    const ip = { key: 'ops.text.ip.convert.errors.leadingZero', values: { offset: '16' } };
    expect(errorByteOf('text.ip.convert', 'i', ip)).toBe(16);
    const mime = {
      key: 'ops.encode.mime.decode.errors.badBytes',
      values: { offset: '22', charset: 'UTF-8' },
    };
    expect(errorByteOf('encode.mime.decode', 'm', mime)).toBe(22);
    // Filter bytes and Remove ANSI never refuse
    expect(errorByteOf('bytes.filter.filter', 'f', ip)).toBeNull();
    expect(errorByteOf('text.ansi.remove', 'a', ip)).toBeNull();
  });

  it('no mark for an op that is not a parser, or with no error', () => {
    expect(errorByteOf('format.json.format', 'p', syntax({ offset: '4' }))).toBeNull();
    expect(errorByteOf('record.path.query', 'p', syntax({ offset: '4' }))).toBeNull();
    expect(errorByteOf('parse.yaml.parse', 'p', undefined)).toBeNull();
    expect(errorByteOf('parse.yaml.parse', 'p', null)).toBeNull();
  });

  it('no mark for an error upstream that stopped the parser', () => {
    expect(errorByteOf('parse.yaml.parse', 'p', syntax({ offset: '4' }, 'decode'))).toBeNull();
  });

  it('no mark for an error with no offset, or an offset that is not a byte', () => {
    expect(errorByteOf('parse.toml.parse', 'p', syntax({ line: '1' }))).toBeNull();
    for (const offset of ['', '-1', '1.5', '0x10', 'abc', '1e3', '99999999999999999999'])
      expect(errorByteOf('parse.toml.parse', 'p', syntax({ offset }))).toBeNull();
  });
});
