import { hexCopyText, hexOnly, parseHexPaste } from './hex-paste';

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

describe('text that can only be hex', () => {
  const hex = (text: string) => {
    const bytes = hexOnly(text);
    return bytes && Buffer.from(bytes).toString('hex');
  };

  it.each([
    ['89 50 4E 47', '89504e47'],
    ['89:50:4e', '89504e'],
    ['89-50-4E-47', '89504e47'],
    ['de ad be ef', 'deadbeef'],
    ['  89  50 4e \r\n 47 0d 0a\n', '89504e470d0a'],
    ['89 50 4e\n47', '89504e47'],
    ['00:aa:01:\n    02:03', '00aa010203'],
    ['\\x89\\x50', '8950'],
    ['0x89 0x50', '8950'],
    ['0x89, 0x50, 0x4e', '89504e'],
    ['0x89504E47', '89504e47'],
    ['89:50:4e:', '89504e'],
  ])('%j is the bytes %s', (text, bytes) => expect(hex(text)).toBe(bytes));

  it.each([
    '20271',
    'deadbeef',
    '89504E470D0A1A0A',
    '0x4E47',
    '0x89504E4',
    '\\x89',
    '12:30:45',
    '10 20 30',
    '2026-12-26',
    'A4 A5',
    'be ad',
    '89 50 4E 4',
    '89 50:4E 47',
    '89 50 4E 47 PNG',
    'ab',
    // Cells of a table: a row and a column
    'A1\tB2\tC3',
    'BE\r\nDE\r\nCA\r\nAE\r\n',
    'BE:\nDE:\nCA:',
    '',
  ])('%j stays text', text => expect(hexOnly(text)).toBeNull());

  it('reads long ones', () => {
    expect(hexOnly('4a '.repeat(2_000_000))).toHaveLength(2_000_000);
    expect(hexOnly('4a '.repeat(1_000_000) + 'x')).toBeNull();
    expect(hexOnly('\\x4a'.repeat(4_000_000))).toHaveLength(4_000_000);
    expect(hexOnly('0x4a, '.repeat(3_000_000))).toHaveLength(3_000_000);
    expect(hexOnly(`0x${'4a'.repeat(8_000_000)}`)).toHaveLength(8_000_000);
    expect(parseHexPaste('\\x4a'.repeat(4_000_000))).toHaveLength(4_000_000);
  });
});

describe('copied hex', () => {
  it('is lower-case pairs with a space between bytes', () => {
    expect(hexCopyText(Uint8Array.of(0xde, 0xad, 0x0f))).toBe('de ad 0f');
    expect(hexCopyText(new Uint8Array(0))).toBe('');
  });
});
