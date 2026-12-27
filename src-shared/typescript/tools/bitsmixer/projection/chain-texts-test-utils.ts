/** A document whose chains hold texts in the encodings whose tables come later */
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';

const at = { x: 0, y: 0 };

/** Each with its bytes, by the encoding's own table */
const TEXTS = {
  gbk: { text: '中文', hex: 'd6d0cec4' },
  shift_jis: { text: '日本', hex: '93fa967b' },
  'euc-kr': { text: '한글', hex: 'c7d1b1db' },
};
export const TEXT_BYTES = Object.values(TEXTS).map(({ hex }) => hex);

export function chainAround(letter: string, node: object, end: object, sources: object[]) {
  const chain = {
    id: `ch-${letter.repeat(32)}`,
    hash: '',
    defVersion: 1,
    history: [],
    card: {
      name: `Chain ${letter}`,
      description: '',
      aliases: [],
      category: 'chain',
      colour: null,
    },
    inputs: [],
    outputs: [{ port: 'o1', node: 'co' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        node,
        {
          ...{ type: 'chainOutput', id: 'co', ...at, port: 'o1' },
          ...{ valueType: 'bytes', order: 0, name: 'out' },
        },
      ],
      edges: [{ from: end, to: { node: 'co', port: 'in' } }],
    },
    sources,
    view: { zoom: 1, pan: at },
  } as unknown as ChainDoc;
  chain.hash = hashChain(chain);
  return chain;
}

/** A chain of one Input that holds a text */
export const textChain = (letter: string, encoding: string, value: string) =>
  chainAround(
    letter,
    { id: 'n1', type: 'input', ...at, source: 's1' },
    { node: 'n1', port: 'out' },
    [
      {
        ...{ id: 's1', kind: 'data', kindVersion: 1, mode: 'inline' },
        ...{ form: 'text', encoding, value },
      },
    ]
  );

export const instanceOf = (id: string, { id: chain, hash }: ChainDoc) => ({
  ...{ id, type: 'chain', chain, hash, params: {} },
  ...at,
});

/**
 * A chain with a GBK text, one with a Shift JIS and one with an EUC-KR text, and one that holds the
 * first; the first two on a sheet with views, the others on another
 */
export function manifestWithTexts(): ManifestDoc {
  const chains = Object.entries(TEXTS).map(([encoding, { text }], k) =>
    textChain('abc'[k], encoding, text)
  );
  const outer = chainAround('d', instanceOf('i1', chains[0]), { node: 'i1', port: 'o1' }, []);
  const sheetOf = (id: string, held: readonly ChainDoc[]) => ({
    ...{ id, displayName: `Sheet ${id}`, zoom: 1, pan: at },
    nodes: held.flatMap((chain, k) => [
      instanceOf(`n${k}`, chain),
      {
        ...{ id: `v${k}`, type: 'monitor', ...at, monitorType: 'hex', width: 400, height: 200 },
        name: `View ${id}${k}`,
      },
    ]),
    edges: held.map((_, k) => ({
      from: { node: `n${k}`, port: 'o1' },
      to: { node: `v${k}`, port: 'in' },
    })),
  });
  return {
    ...{ tool: 'bitsmixer', version: 1, id: 'doc' },
    sheets: [sheetOf('s1', chains.slice(0, 2)), sheetOf('s2', [chains[2], outer])],
    sources: [],
    chains: [...chains, outer],
  } as unknown as ManifestDoc;
}
