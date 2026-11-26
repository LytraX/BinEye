/**
 * Which tool a file is for, from its first bytes (detect.ts): a BitsMixer container, another ZIP, a
 * Words document.
 */
import { BITSMIXER_MIMETYPE } from '../bitsmixer';
import { DETECT_BYTES, detectFileKind } from './detect';

describe('detecting the tool on Open', () => {
  const zipHead = (name: string, body: string, extra = 0): Uint8Array => {
    const b = new Uint8Array(30 + name.length + extra + body.length);
    b.set([0x50, 0x4b, 3, 4]);
    b[26] = name.length;
    b[28] = extra;
    b.set(
      [...name].map(c => c.charCodeAt(0)),
      30
    );
    b.set(
      [...body].map(c => c.charCodeAt(0)),
      30 + name.length + extra
    );
    return b;
  };
  test('a BitsMixer container', () => {
    const head = zipHead('mimetype', BITSMIXER_MIMETYPE);
    expect(head.length).toBe(DETECT_BYTES);
    expect(detectFileKind(head)).toBe('bitsmixer');
  });
  test('another ZIP is neither', () => {
    expect(detectFileKind(zipHead('mimetype', 'application/epub+zip...........'))).toBe('unknown');
    expect(detectFileKind(zipHead('word/doc', BITSMIXER_MIMETYPE))).toBe('unknown');
    expect(detectFileKind(zipHead('mimetype', BITSMIXER_MIMETYPE, 4))).toBe('unknown');
  });
  test('a Words document: { after whitespace or a BOM', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(detectFileKind(enc('{"tool":"words"'))).toBe('words');
    expect(detectFileKind(enc('\r\n  {'))).toBe('words');
    expect(detectFileKind(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b]))).toBe('words');
    expect(detectFileKind(enc('hello'))).toBe('unknown');
    expect(detectFileKind(new Uint8Array())).toBe('unknown');
  });
});
