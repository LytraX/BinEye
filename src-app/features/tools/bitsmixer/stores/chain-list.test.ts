import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { listChains } from './chain-list';

const id = (n: number) => `ch-${n.toString(16).padStart(32, '0')}`;

/** A one-node chain version: its id, name and history; `unit` makes another version */
function version(
  chainId: string,
  name: string,
  history: string[] = [],
  unit = 1,
  extra: Partial<ChainDoc> = {}
): ChainDoc {
  const at = { x: 0, y: 0 };
  const d = {
    id: chainId,
    defVersion: 1,
    hash: '',
    history,
    card: { name },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          id: 'c1',
          type: 'chainInput',
          port: 'i1',
          name: 'In',
          order: 0,
          valueType: 'bytes',
          ...at,
        },
        { id: 'r', type: 'op', op: 'bytes.order.reverse', params: { unit }, ...at },
        {
          id: 'c2',
          type: 'chainOutput',
          port: 'o1',
          name: 'Out',
          order: 0,
          valueType: 'bytes',
          ...at,
        },
      ],
      edges: [],
    },
    sources: [],
    view: { zoom: 1, pan: at },
    ...extra,
  } as unknown as ChainDoc;
  return { ...d, hash: hashChain(d) };
}

describe('the chains the picker lists', () => {
  const shipped = version('encode.fixture.reverse', 'Reverse', [], 1, {
    card: { name: 'Reverse', category: 'encode' },
  });
  const builtIn = new Map([[shipped.id, shipped]]);

  it('puts built-in chains in their category, the library’s in Chains, the rest in this document', () => {
    const lib = version(id(1), 'Library one');
    const own = version(id(2), 'Mine');
    const rows = listChains([own], [{ chain: lib, uses: [] }], {
      library: new Map([[lib.id, { id: lib.id, chain: lib }]]),
      builtIn,
    });
    expect(rows.map(r => [r.id, r.origin, r.place])).toEqual([
      [shipped.id, 'builtIn', 'category'],
      [lib.id, 'library', 'library'],
      [own.id, 'document', 'document'],
    ]);
    expect(rows.every(r => r.key === `chain:${r.id}`)).toBe(true);
  });

  it('lists an embedded built-in chain this BinEye doesn’t ship under this document', () => {
    const foreign = version('encode.other.thing', 'Elsewhere');
    const rows = listChains([foreign], null, { library: null, builtIn });
    expect(rows.find(r => r.id === foreign.id)).toMatchObject({
      origin: 'builtIn',
      place: 'document',
      lineage: { case: 'notShipped' },
    });
  });

  it('adds the library’s version and says the document holds another', () => {
    const old = version(id(3), 'Masked', ['sha256:' + '1'.repeat(64)], 1);
    const newer = version(id(3), 'Masked', [old.hash], 2);
    const rows = listChains([old], [{ chain: newer, uses: [] }], {
      library: new Map([[newer.id, { id: newer.id, chain: newer }]]),
      builtIn: new Map(),
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].version.hash).toBe(newer.hash);
    expect(rows[0].inDocument.map(v => v.hash)).toEqual([old.hash]);
    expect(rows[0].lineage?.case).toBe('newerAtSource');
  });

  it('lists a document chain once, its newest version first, until the library is read', () => {
    const a = version(id(4), 'Two versions', [], 1);
    const b = version(id(4), 'Two versions', [a.hash], 2);
    const rows = listChains([a, b], null, { library: null, builtIn: new Map() });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ place: 'document', version: { hash: b.hash } });
    expect(rows[0].inDocument.map(v => v.hash)).toEqual([b.hash, a.hash]);
    expect(rows[0].lineage?.case).toBe('unknown');
  });
});
