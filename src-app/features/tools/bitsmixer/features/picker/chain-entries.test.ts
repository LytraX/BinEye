import { hashChain } from '@shared/format/bitsmixer/chains';
import { CATEGORIES } from '@shared/tools/bitsmixer/op-spec';
import { CATEGORY_ORDER } from '@/bitsmixer/engine/ops';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { Entry } from './entry';
import { chainEntry, chainsGroup, withBuiltInChains } from './chain-entries';
import { searchSidebarEntries as searchEntries } from '@features/node-canvas/picker/ops-sidebar-search';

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

  it('lists every category a built-in chain may name (the chain folder checks it is one)', () => {
    expect([...CATEGORY_ORDER].sort()).toEqual([...CATEGORIES].sort());
  });

  it('finds a built-in chain by its id, as an op is found', () => {
    const d = {
      id: 'encode.fixture.reverse-hex',
      defVersion: 1,
      hash: '',
      history: [],
      card: { name: 'Reverse to hex', category: 'encode' },
      inputs: [],
      outputs: [],
      params: [],
      pair: null,
      sheet: { nodes: [], edges: [] },
      sources: [],
      view: { zoom: 1, pan: { x: 0, y: 0 } },
    } as unknown as ChainDoc;
    const version = { ...d, hash: hashChain(d) };
    const e = chainEntry((k: string) => k, {
      key: `chain:${version.id}`,
      id: version.id,
      origin: 'builtIn',
      place: 'category',
      version,
      uses: [],
      inDocument: [],
      lineage: null,
    });
    expect(searchEntries([e], 'fixture').map(x => x.key)).toEqual([e.key]);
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
