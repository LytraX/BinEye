import type { Entry } from './picker';
import { chainsGroup, withBuiltInChains } from './chain-entries';
import { searchEntries } from './picker-search';

const entry = (key: string, title: string, group: string, extra: Partial<Entry> = {}): Entry =>
  ({
    key,
    title,
    aliases: [],
    description: '',
    node: { kind: 'input' },
    group,
    color: '',
    inputs: [],
    outputs: [],
    ...extra,
  }) as Entry;

describe('the picker’s chain entries', () => {
  it('places a built-in chain among its category’s ops by title, the ops keeping their order', () => {
    const ops = [
      entry('encode.base64.decode', 'Base64 decode', 'encode'),
      entry('encode.hex.encode', 'Hex encode', 'encode'),
      entry('encode.url.decode', 'URL decode', 'encode'),
      entry('text.case.upper', 'Upper case', 'text'),
    ];
    const chains = [
      entry('chain:encode.pem.strip-decode', 'PEM strip and decode', 'encode'),
      entry('chain:text.fixture.last', 'Zebra', 'text'),
      entry('chain:encode.fixture.first', 'Ascii armour', 'encode'),
    ];
    expect(withBuiltInChains(ops, chains).map(e => e.title)).toEqual([
      'Ascii armour',
      'Base64 decode',
      'Hex encode',
      'PEM strip and decode',
      'URL decode',
      'Upper case',
      'Zebra',
    ]);
  });

  it('lists the library’s chains by title, then the document’s own', () => {
    const list = chainsGroup([
      entry('chain:b', 'Beta', 'chains', { inDocument: true }),
      entry('chain:y', 'Yankee', 'chains'),
      entry('chain:a', 'Alpha', 'chains', { inDocument: true }),
      entry('chain:x', 'Xray', 'chains'),
    ]);
    expect(list.map(e => e.title)).toEqual(['Xray', 'Yankee', 'Alpha', 'Beta']);
  });

  it('is found as an op is: by name and keywords first, then by description', () => {
    const list = [
      entry('encode.base64.decode', 'Base64 decode', 'encode', {
        description: 'Reads a certificate’s body',
      }),
      entry('chain:a', 'Strip PEM and decode', 'chains', { aliases: ['certificate'] }),
    ];
    expect(searchEntries(list, 'certificate').map(e => e.key)).toEqual([
      'chain:a',
      'encode.base64.decode',
    ]);
    expect(searchEntries(list, 'strip').map(e => e.key)).toEqual(['chain:a']);
  });
});
