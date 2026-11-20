import { searchEntries, type PickerEntry } from './picker-search';

const entries: PickerEntry[] = [
  {
    key: 'encode.base64.decode',
    title: 'Base64 decode',
    aliases: ['b64', 'atob'],
    description: 'Turns Base64 text back into bytes',
  },
  {
    key: 'cipher.aes.cbc-decrypt',
    title: 'AES-CBC decrypt',
    aliases: ['aes', 'rijndael'],
    description: 'Decrypts AES in CBC mode',
  },
  {
    key: 'bytes.order.reverse',
    title: 'Reverse',
    aliases: ['flip'],
    description: 'Reverses bytes',
  },
  { key: 'monitor.hex', title: 'Hex', aliases: [], description: 'The bytes as hex' },
];

describe('the picker search', () => {
  it('shows everything for an empty query', () => {
    expect(searchEntries(entries, '  ')).toHaveLength(4);
  });

  it('matches titles, ids and aliases', () => {
    expect(searchEntries(entries, 'aes').map(e => e.key)).toEqual(['cipher.aes.cbc-decrypt']);
    expect(searchEntries(entries, 'B64').map(e => e.key)).toEqual(['encode.base64.decode']);
    expect(searchEntries(entries, 'order').map(e => e.key)).toEqual(['bytes.order.reverse']);
    expect(searchEntries(entries, 'flip').map(e => e.key)).toEqual(['bytes.order.reverse']);
  });

  it('every word must match', () => {
    expect(searchEntries(entries, 'aes decrypt').map(e => e.key)).toEqual([
      'cipher.aes.cbc-decrypt',
    ]);
    expect(searchEntries(entries, 'aes reverse')).toEqual([]);
  });

  it('puts names before descriptions, and titles that start with the query first', () => {
    // "bytes" is Reverse's id (bytes.order...) and in Base64's and Hex's descriptions
    expect(searchEntries(entries, 'bytes').map(e => e.key)).toEqual([
      'bytes.order.reverse',
      'encode.base64.decode',
      'monitor.hex',
    ]);
    expect(searchEntries(entries, 'de').map(e => e.key)[0]).toBe('encode.base64.decode');
  });

  it('a word of the title before an alias: "json" finds Parse JSON before Tree view', () => {
    const json: PickerEntry[] = [
      { key: 'monitor.tree', title: 'Tree view', aliases: ['json', 'record'], description: '' },
      { key: 'parse.json.parse', title: 'Parse JSON', aliases: ['json'], description: '' },
    ];
    expect(searchEntries(json, 'json').map(e => e.key)).toEqual([
      'parse.json.parse',
      'monitor.tree',
    ]);
  });
});
