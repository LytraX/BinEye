/** The Check monitor's words (design section 5): what a failing row says */
import { i18n } from '@i18n';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import {
  failureWords,
  hexWords,
  operandWords,
  textWords,
  valueWords,
  wholeChars,
} from '@shared/tools/bitsmixer/check/check-words';
import type { Tr } from '@shared/tools/bitsmixer/tr';

/** The app's own texts, its plurals and interpolation */
const t: Tr = (key, values) => i18n.t(key as never, values as never) as unknown as string;

const num = (n: number) => {
  const b = new Uint8Array(12);
  b.set([1, 1, 64, 0]);
  new DataView(b.buffer).setFloat64(4, n, true);
  return { type: 'number', head: b, size: 12 };
};
const int = (n: number) => ({ type: 'number', head: new Uint8Array([0, 0, 8, 0, n]), size: 5 });
const text = (s: string) => {
  const head = new TextEncoder().encode(s);
  return { type: 'text', head, size: head.byteLength };
};
const bytes = (...b: number[]) => ({ type: 'bytes', head: new Uint8Array(b), size: b.length });
const row = (r: Omit<CheckRow, 'id'>): CheckRow => ({ id: 'r1', ...r });

describe('the words of a failing row', () => {
  it('a number not > 5, an item of a list', () => {
    const r = row({
      what: { input: 'a', prop: 'path', path: '$.items[*].price', itemType: 'number' },
      test: 'gt',
      against: { kind: 'typed', text: '5' },
    });
    expect(failureWords(t, r, 'number', { left: num(4.95), item: { index: 6, count: 40 } })).toBe(
      'item 7 of 40: 4.95 is not > 5'
    );
  });

  it('any: none of the items', () => {
    const r = row({
      what: { input: 'a', prop: 'items' },
      test: 'gt',
      against: { kind: 'typed', text: '100' },
      quant: 'any',
    });
    expect(failureWords(t, r, 'number', { item: { index: 0, count: 40 } })).toBe(
      'none of 40 items is > 100'
    );
  });

  it('none: the first item that passes', () => {
    const r = row({
      what: { input: 'a', prop: 'items' },
      test: 'eq',
      against: { kind: 'typed', text: '0' },
      quant: 'none',
    });
    expect(failureWords(t, r, 'number', { item: { index: 2, count: 9 }, left: int(0) })).toBe(
      'item 3 of 9 is = 0, and none should'
    );
  });

  it('exactly n: how many passed', () => {
    const r = row({
      what: { input: 'a', prop: 'items' },
      test: 'gt',
      against: { kind: 'typed', text: '0' },
      quant: 'exactly',
      n: 2,
    });
    expect(failureWords(t, r, 'number', { item: { index: 0, count: 5 }, passing: 4 })).toBe(
      '4 of 5 items pass, not 2'
    );
  });

  it('bytes that start with other bytes', () => {
    const r = row({
      what: { input: 'a', prop: 'value' },
      test: 'starts',
      against: { kind: 'typed', text: '89 50 4E 47', form: 'hex' },
    });
    expect(
      failureWords(t, r, 'bytes', {
        left: bytes(0x89, 0x50, 0x4e, 0x46),
        edge: new Uint8Array([0x89, 0x50, 0x4e, 0x46]),
      })
    ).toBe('starts with 89 50 4E 46, not 89 50 4E 47');
  });

  it('two values that differ: where, and each side’s byte', () => {
    const r = row({
      what: { input: 'a', prop: 'value' },
      test: 'eq',
      against: { kind: 'input', operand: { input: 'b', prop: 'value' } },
    });
    const left = { ...bytes(0x3a), size: 1000 };
    const right = { ...bytes(0x3b), size: 1000 };
    expect(failureWords(t, r, 'bytes', { same: 0x1f4, left, right })).toBe(
      'differ at byte 0x1F4: 3A, not 3B'
    );
    // One the start of the other
    expect(
      failureWords(t, r, 'bytes', {
        same: 5,
        left: { ...bytes(), size: 5 },
        right: { ...bytes(0x20), size: 11 },
      })
    ).toBe('5 bytes, not 11: equal for the first 5');
  });

  it('text that differs inside a character: each side from that character, whole', () => {
    const r = row({
      what: { input: 'a', prop: 'value' },
      test: 'eq',
      against: { kind: 'input', operand: { input: 'b', prop: 'value' } },
    });
    // "café" and "cafè" (é C3 A9, è C3 A8): they differ at the é's second byte; each side's head
    // starts at the byte before, as the facts read it
    const side = (s: string) => {
      const all = new TextEncoder().encode(s);
      return { type: 'text', head: all.slice(3), size: all.byteLength };
    };
    const words = failureWords(t, r, 'text', {
      same: 4,
      lead: 1,
      left: side('café au lait'),
      right: side('cafè au lait'),
    });
    expect(words).not.toContain('�');
    expect(words).toBe(
      `differ at byte 0x4: ${textWords('é au lait', 8)}, not ${textWords('è au lait', 8)}`
    );
    // A 4-byte character at byte 5 (U+1F600, F0 9F 98 80 against U+1F601, ... 81), the
    // difference on its last byte, the head 3 bytes back, and the read cut inside a later character
    const emoji = (last: number) => ({
      type: 'text',
      head: new Uint8Array([0xf0, 0x9f, 0x98, last, 0x41, 0xe2, 0x82]),
      size: 40,
    });
    expect(
      failureWords(t, r, 'text', { same: 8, lead: 3, left: emoji(0x80), right: emoji(0x81) })
    ).toBe(`differ at byte 0x8: ${textWords('\u{1F600}A', 8)}, not ${textWords('\u{1F601}A', 8)}`);
  });

  it('line ends: a CR has its own glyph, so CR LF and LF read differently', () => {
    expect(textWords('a\r\nb')).toBe('“a␍⏎b”');
    expect(textWords('a\nb')).toBe('“a⏎b”');
    expect(textWords('a\rb')).toBe('“a␍b”');
    expect(textWords('1\r\n2\n3\r4\n\r5')).toBe('“1␍⏎2⏎3␍4⏎␍5”');
    expect(valueWords(text('x\r\ny'))).toBe('“x␍⏎y”');
    // A PEM block written with CR LF against the same block written with LF: they differ at the
    // first line end (byte 0x1B, after "-----BEGIN PRIVATE KEY-----"), and the words show it
    const r = row({
      what: { input: 'a', prop: 'value' },
      test: 'eq',
      against: { kind: 'input', operand: { input: 'b', prop: 'value' } },
    });
    const from27 = (s: string) => {
      const all = new TextEncoder().encode(s);
      return { type: 'text', head: all.slice(27), size: all.byteLength };
    };
    const lf = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n';
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(
      failureWords(t, r, 'text', { same: 27, lead: 0, left: from27(lf), right: from27(crlf) })
    ).toBe('differ at byte 0x1B: “⏎MIIEvQI…”, not “␍⏎MIIEvQ…”');
  });

  it('wholeChars: back to the character’s lead byte; a cut character left out', () => {
    const b = new TextEncoder().encode('xé€y');
    expect(wholeChars(b, 2, false)).toBe('é€y');
    expect(wholeChars(b, 5, false)).toBe('€y');
    expect(wholeChars(b.slice(0, 5), 0, true)).toBe('xé');
    expect(wholeChars(b.slice(0, 5), 0, false)).toBe('xé�');
    expect(wholeChars(b, 0, true)).toBe('xé€y');
  });

  it('a path that finds nothing, a match of another kind, a text that isn’t UTF-8', () => {
    const path = { input: 'a', prop: 'path' as const, path: '$.port' };
    expect(failureWords(t, row({ what: path, test: 'exists' }), 'text', { matches: 0 })).toBe(
      'the path finds nothing'
    );
    expect(failureWords(t, row({ what: path, test: 'missing' }), 'text', { matches: 2 })).toBe(
      'the path finds 2 values'
    );
    expect(
      failureWords(
        t,
        row({ what: path, test: 'ofType', against: { kind: 'typed', text: 'number' } }),
        'text',
        {
          left: text('8080'),
          kind: 'string',
          item: { index: 0, count: 1 },
        }
      )
    ).toBe('item 1 of 1: “8080” is string, not number');
    expect(
      failureWords(t, row({ what: { input: 'a', prop: 'value' }, test: 'utf8' }), 'bytes', {})
    ).toBe('isn’t valid UTF-8');
  });

  it('not within a tolerance', () => {
    const r = row({
      what: { input: 'b', prop: 'value' },
      test: 'within',
      against: { kind: 'typed', text: '59.97' },
      tolerance: '0.005',
    });
    expect(failureWords(t, r, 'number', { left: num(59.98), right: num(59.97) })).toBe(
      '59.98 is not within 0.005 of 59.97'
    );
  });
});

describe('the values in the words', () => {
  it('shows each type as the views do', () => {
    expect(valueWords(num(0.1 + 0.2))).toBe('0.30000000000000004');
    expect(valueWords(int(200))).toBe('200');
    expect(valueWords({ type: 'bool', head: new Uint8Array([1]), size: 1 })).toBe('true');
    expect(valueWords(text('line one\nline two'))).toBe('“line one⏎line two”');
    expect(hexWords(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe(
      '89 50 4E 47 0D 0A 1A 0A …'
    );
    expect(textWords('x'.repeat(50))).toBe(`“${'x'.repeat(40)}…”`);
  });

  it('names what a row checks', () => {
    expect(operandWords(t, { input: 'a', prop: 'value' })).toBe('a');
    expect(operandWords(t, { input: 'c', prop: 'size' })).toBe('c size');
    expect(operandWords(t, { input: 'a', prop: 'path', path: '$.items[*].price' })).toBe(
      'a $.items[*].price'
    );
    expect(operandWords(t, { input: 'a', prop: 'item', index: -1 })).toBe('a item -1');
  });
});

it('of a value made with a secret, only that it didn’t pass', () => {
  const r = row({
    what: { input: 'a', prop: 'value' },
    test: 'gt',
    against: { kind: 'typed', text: '5' },
  });
  const facts = { covered: true, left: num(4.95), item: { index: 6, count: 40 } } as const;
  expect(failureWords(t, r, 'number', facts)).toBe('Covered');
});
