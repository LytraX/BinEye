import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import { exactText, inlineRef, readsAsText, withLook } from './input-value';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';

const bytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (b: Uint8Array | null) => (b ? Buffer.from(b).toString('hex') : null);
const GREEK = 'Καλημέρα';

describe("an Input node's value in the manifest", () => {
  it('reads the old form: hex, and text as UTF-8', () => {
    const h: InlineDataDoc = {
      id: 's',
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'hex',
      value: '00ff',
    };
    expect(hex(inlineBytes(h))).toBe('00ff');
    expect(lookOf(h)).toEqual({ mode: 'hex', encoding: 'utf-8' });
    const t: InlineDataDoc = { ...h, form: 'text', value: GREEK };
    expect(hex(inlineBytes(t))).toBe(Buffer.from(GREEK, 'utf8').toString('hex'));
    expect(lookOf(t)).toEqual({ mode: 'text', encoding: 'utf-8' });
    expect(lookOf(undefined)).toEqual({ mode: 'hex', encoding: 'utf-8' });
  });

  it('writes hex in Hex mode, whatever the bytes', () => {
    const r = inlineRef('s', bytes('414243'), { mode: 'hex', encoding: 'utf-8' });
    expect(r).toEqual({
      id: 's',
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'hex',
      value: '414243',
    });
  });

  it('writes UTF-8 text as version 1, readable by older builds', () => {
    const b = new TextEncoder().encode(GREEK);
    const r = inlineRef('s', b, { mode: 'text', encoding: 'utf-8' }, { name: 'notes.txt' });
    expect(r).toEqual({
      id: 's',
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'text',
      value: GREEK,
      name: 'notes.txt',
    });
    expect(hex(inlineBytes(r))).toBe(hex(b));
  });

  it('writes text in another encoding as version 2, with its encoding', () => {
    const b = Uint8Array.from(Buffer.from(GREEK, 'utf16le'));
    const r = inlineRef('s', b, { mode: 'text', encoding: 'utf-16le' });
    expect(r).toMatchObject({ kindVersion: 2, form: 'text', encoding: 'utf-16le', value: GREEK });
    expect(hex(inlineBytes(r))).toBe(hex(b));
    expect(lookOf(r)).toEqual({ mode: 'text', encoding: 'utf-16le' });
  });

  it('keeps bytes that are not valid text as hex, the editor still in Text', () => {
    const r = inlineRef('s', bytes('41ff42'), { mode: 'text', encoding: 'utf-8' });
    expect(r).toMatchObject({ kindVersion: 1, form: 'hex', value: '41ff42', view: 'text' });
    expect(lookOf(r)).toEqual({ mode: 'text', encoding: 'utf-8' });
    expect(hex(inlineBytes(r))).toBe('41ff42');
  });

  it('switches the look without changing the bytes', () => {
    const r = inlineRef('s', bytes('9a03b103'), { mode: 'hex', encoding: 'utf-8' });
    const t = withLook(r, { mode: 'text', encoding: 'utf-16le' }) as InlineDataDoc;
    expect(t).toMatchObject({ form: 'text', value: 'Κα', encoding: 'utf-16le', kindVersion: 2 });
    expect(hex(inlineBytes(t))).toBe('9a03b103');
    const back = withLook(t, { mode: 'hex', encoding: 'utf-16le' }) as InlineDataDoc;
    expect(back).toMatchObject({ form: 'hex', value: '9a03b103', kindVersion: 1 });
    // An embedded value: only the look changes
    const e = withLook(
      {
        id: 'e',
        kind: 'data',
        kindVersion: 1,
        mode: 'embedded',
        size: 9,
        entry: 'sources/e/1.bin',
        masking: null,
      },
      { mode: 'text', encoding: 'iso-8859-1' }
    );
    expect(e).toMatchObject({ form: 'text', encoding: 'iso-8859-1', entry: 'sources/e/1.bin' });
  });

  it('gives no bytes for a text in an encoding this build lacks', () => {
    const r = {
      id: 's',
      kind: 'data',
      kindVersion: 2,
      mode: 'inline',
      form: 'text',
      // The CJK encodings come in batch 2c
      encoding: 'shift_jis',
      value: GREEK,
    } as InlineDataDoc;
    expect(inlineBytes(r)).toBeNull();
  });

  it("reads a text in every encoding of the table, as Windows-1253's Greek", () => {
    const r = {
      id: 's',
      kind: 'data',
      kindVersion: 2,
      mode: 'inline',
      form: 'text',
      encoding: 'windows-1253',
      value: GREEK,
    } as InlineDataDoc;
    expect(Array.from(inlineBytes(r) ?? [])).toEqual([
      0xca, 0xe1, 0xeb, 0xe7, 0xec, 0xdd, 0xf1, 0xe1,
    ]);
  });

  it('exactText is the text only when it gives the same bytes back', () => {
    expect(exactText(bytes('414243'), 'utf-8')).toBe('ABC');
    expect(exactText(bytes('41ff'), 'utf-8')).toBeNull();
    expect(exactText(bytes('41'), 'utf-16le')).toBeNull();
    expect(exactText(bytes('ff'), 'iso-8859-1')).toBe('ÿ');
  });
});

describe('readsAsText: a loaded file opens in Text when its bytes read', () => {
  const utf8 = (s: string) => new TextEncoder().encode(s);

  it('reads a text file, a CRLF file, tab and FF, an empty file and a BOM', () => {
    expect(readsAsText(utf8('hello, Καλημέρα'))).toBe(true);
    expect(readsAsText(utf8('GET / HTTP/1.1\r\nHost: a\r\n\r\n'))).toBe(true);
    expect(readsAsText(utf8('a\tb\fc'))).toBe(true);
    expect(readsAsText(new Uint8Array(0))).toBe(true);
    expect(readsAsText(bytes('efbbbf6869'))).toBe(true);
  });

  it('gives Hex for a PNG, a UTF-8 file with a NUL or an ESC, and Latin-1 bytes', () => {
    expect(readsAsText(bytes('89504e470d0a1a0a0000000d49484452'))).toBe(false);
    expect(readsAsText(utf8('text\u0000more'))).toBe(false);
    expect(readsAsText(utf8('\u001b[31mred'))).toBe(false);
    // "café" in Latin-1: E9 is not valid UTF-8
    expect(readsAsText(bytes('636166e9'))).toBe(false);
  });

  it('forgives a character cut short at the end of the first bytes only', () => {
    const cut = utf8('ab' + 'έ').subarray(0, 3);
    expect(readsAsText(cut, true)).toBe(true);
    expect(readsAsText(cut, false)).toBe(false);
  });
});
