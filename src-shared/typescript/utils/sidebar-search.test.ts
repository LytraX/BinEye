import {
  sidebarGroups as pickerGroups,
  pinnedEntries,
  searchSidebarEntries as searchEntries,
  toggleFolded,
  togglePinned,
  type SidebarSearchEntry as PickerEntry,
} from './sidebar-search';

const entries: PickerEntry[] = [
  {
    key: 'encode.base64.decode',
    title: 'Base64 decode',
    aliases: ['b64', 'atob'],
    description: 'Turns Base64 text back into bytes',
  },
  {
    key: 'cipher.aes.decrypt',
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
    expect(searchEntries(entries, 'aes').map(e => e.key)).toEqual(['cipher.aes.decrypt']);
    expect(searchEntries(entries, 'B64').map(e => e.key)).toEqual(['encode.base64.decode']);
    expect(searchEntries(entries, 'order').map(e => e.key)).toEqual(['bytes.order.reverse']);
    expect(searchEntries(entries, 'flip').map(e => e.key)).toEqual(['bytes.order.reverse']);
  });

  it('every word must match', () => {
    expect(searchEntries(entries, 'aes decrypt').map(e => e.key)).toEqual(['cipher.aes.decrypt']);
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

  it('the whole title before one that goes on after it', () => {
    const compare: PickerEntry[] = [
      { key: 'image.compare.images', title: 'Compare images', aliases: [], description: '' },
      { key: 'number.compare', title: 'Compare', aliases: [], description: '' },
    ];
    expect(searchEntries(compare, 'compare').map(e => e.title)).toEqual([
      'Compare',
      'Compare images',
    ]);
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

describe('the picker groups and their folding', () => {
  type Entry = PickerEntry & { group: string };
  const grouped: Entry[] = [
    { key: 'file', title: 'File', aliases: [], description: 'Opens a file', group: 'inputs' },
    { ...entries[0], group: 'encode' },
    { ...entries[1], group: 'cipher' },
    { ...entries[2], group: 'bytes' },
    { ...entries[3], group: 'monitors' },
  ];
  const order = ['inputs', 'monitors', 'encode', 'bytes', 'cipher'];
  const shown = (query: string, folded: string[]) =>
    pickerGroups(grouped, query, order, folded).map(g => [g.group, g.open, g.entries.length]);

  it('without a search: every group in its order, open unless folded', () => {
    expect(shown('', [])).toEqual([
      ['inputs', true, 1],
      ['monitors', true, 1],
      ['encode', true, 1],
      ['bytes', true, 1],
      ['cipher', true, 1],
    ]);
    expect(shown('', ['encode', 'cipher']).map(g => g[1])).toEqual([
      true,
      true,
      false,
      true,
      false,
    ]);
  });

  it('a search opens every group with a match, in the order of its best match', () => {
    // "bytes": Reverse by its id first, then Base64 and Hex by their descriptions
    expect(shown('bytes', ['encode', 'bytes', 'monitors'])).toEqual([
      ['bytes', true, 1],
      ['encode', true, 1],
      ['monitors', true, 1],
    ]);
  });

  it('a folded group stays folded across a search and its clearing', () => {
    let folded = toggleFolded([], 'encode');
    folded = toggleFolded(folded, 'cipher');
    expect(shown('aes', folded)).toEqual([['cipher', true, 1]]);
    // The search changes nothing in what's folded: cleared, the same groups are folded again
    expect(
      shown('  ', folded)
        .filter(g => !g[1])
        .map(g => g[0])
    ).toEqual(['encode', 'cipher']);
  });

  it('a category added later (not in the stored list) starts open', () => {
    const later: Entry[] = [
      ...grouped,
      { key: 'x', title: 'Extra', aliases: [], description: '', group: 'newcat' },
    ];
    const groups = pickerGroups(later, '', [...order, 'newcat'], ['encode', 'oldcat']);
    expect(groups.find(g => g.group === 'newcat')?.open).toBe(true);
    expect(groups.find(g => g.group === 'encode')?.open).toBe(false);
  });

  it('a toggle folds an open group and opens a folded one', () => {
    expect(toggleFolded([], 'bits')).toEqual(['bits']);
    expect(toggleFolded(['bits', 'hash'], 'bits')).toEqual(['hash']);
  });
});

describe('operations found by their names', () => {
  const math: PickerEntry[] = [
    { key: 'math.arithmetic.two', title: 'Arithmetic', aliases: ['plus'], description: '' },
    {
      key: 'math.arithmetic.two#add',
      title: 'ADD · Arithmetic',
      aliases: ['add', 'plus', '+'],
      description: '',
      searchOnly: true,
    },
  ];
  it('lists an operation only while searching', () => {
    expect(searchEntries(math, '').map(e => e.key)).toEqual(['math.arithmetic.two']);
  });
  it('finds it by its name, first', () => {
    expect(searchEntries(math, 'add').map(e => e.key)).toEqual(['math.arithmetic.two#add']);
    expect(searchEntries(math, 'plus')[0].key).toBe('math.arithmetic.two');
  });
});

describe('the pins', () => {
  it('pinned entries come in the order they were pinned; a key that is no entry is passed over', () => {
    expect(
      pinnedEntries(entries, ['monitor.hex', 'gone.op', 'encode.base64.decode']).map(e => e.key)
    ).toEqual(['monitor.hex', 'encode.base64.decode']);
  });

  it('a toggle adds at the end, or takes out', () => {
    expect(togglePinned([], 'a')).toEqual(['a']);
    expect(togglePinned(['a'], 'b')).toEqual(['a', 'b']);
    expect(togglePinned(['a', 'b'], 'a')).toEqual(['b']);
  });
});
