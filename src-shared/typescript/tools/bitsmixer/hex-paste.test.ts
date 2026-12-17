import { hexCopyText, parseHexPaste } from './hex-paste';

const h = (t: string) => {
  const b = parseHexPaste(t);
  return b === null ? null : Buffer.from(b).toString('hex');
};

describe('pasted hex', () => {
  it('takes the common ways of writing bytes', () => {
    expect(h('de ad be ef')).toBe('deadbeef');
    expect(h('DEADBEEF')).toBe('deadbeef');
    expect(h('0xde, 0xad, 0xbe, 0xef')).toBe('deadbeef');
    expect(h('0xDE,0xAD')).toBe('dead');
    expect(h('{0x01, 0x02, 0x03};')).toBe('010203');
    expect(h('[0x01,0x02]')).toBe('0102');
    expect(h('\\xde\\xad\\xbe')).toBe('deadbe');
    expect(h('de:ad:be:ef')).toBe('deadbeef');
    expect(h('  00 11\n22 33\r\n44  ')).toBe('0011223344');
    expect(h('0x603deb1015ca71be')).toBe('603deb1015ca71be');
    expect(h('0x1, 0x2')).toBe('0102');
  });

  it('gives null for text that is not hex', () => {
    expect(h('hello')).toBeNull();
    expect(h('Καλημέρα')).toBeNull();
    expect(h('abc')).toBeNull(); // an odd count of digits isn't bytes
    expect(h('de ad be e')).toBeNull();
    expect(h('')).toBeNull();
    expect(h('   ')).toBeNull();
    expect(h('0xzz')).toBeNull();
  });
});

describe('copied hex', () => {
  it('is lower-case pairs with a space between bytes', () => {
    expect(hexCopyText(Uint8Array.of(0xde, 0xad, 0x0f))).toBe('de ad 0f');
    expect(hexCopyText(new Uint8Array(0))).toBe('');
  });
});
