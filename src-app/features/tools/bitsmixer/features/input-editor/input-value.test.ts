import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import { exactText, inlineRef, lookOf, withLook } from './input-value';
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
