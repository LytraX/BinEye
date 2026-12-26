/**
 * The sheets of the model tests (late-messages.model.test.tsx, cancel.model.test.tsx) and their clock:
 * the test itself puts Jest's fake timers in place before React loads
 */
import { chainsOf, hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc, ManifestDoc } from '@shared/format/bitsmixer/schema';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import { fromManifest } from '@shared/tools/bitsmixer/edit/manifest-glue';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { resetHistory } from '@/bitsmixer/stores/history';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import type { ModelTransport, Route } from './engine-model-test-utils';
import { runtime } from './runtime';

export const at = { x: 0, y: 0 };
export const wire = (from: string, to: string) => {
  const end = (text: string) => ({ node: text.split('.')[0], port: text.split('.')[1] });
  return { from: end(from), to: end(to) };
};
export const op = (id: string, name: string, params: Record<string, BmParam> = {}) => ({
  ...{ id, type: 'op', ...at, op: name, opVersion: 1, params, forms: {} },
});
export const xor = (id: string, key: string) => op(id, 'bits.logic.xor', { key: { hex: key } });

/** A chain of two XORs */
export const chain = (() => {
  const doc = {
    id: `ch-${'a'.repeat(32)}`,
    hash: '',
    defVersion: 1,
    history: [],
    card: { name: 'Chain', description: '', aliases: [], category: 'chain', colour: null },
    inputs: [{ port: 'i1', node: 'ci' }],
    outputs: [{ port: 'o1', node: 'co' }],
    params: [],
    pair: null,
    sheet: {
      nodes: [
        {
          type: 'chainInput',
          id: 'ci',
          port: 'i1',
          valueType: 'bytes',
          order: 0,
          name: 'i',
          ...at,
        },
        xor('a0', '01'),
        xor('a1', '02'),
        {
          type: 'chainOutput',
          id: 'co',
          port: 'o1',
          valueType: 'bytes',
          order: 1,
          name: 'o',
          ...at,
        },
      ],
      edges: [wire('ci.out', 'a0.in'), wire('a0.out', 'a1.in'), wire('a1.out', 'co.in')],
    },
    sources: [],
    view: { zoom: 1, pan: at },
  } as unknown as ChainDoc;
  doc.hash = hashChain(doc);
  return doc;
})();

/** Opens a document whose text is 'x', as the page does */
export function openManifest(doc: ManifestDoc): void {
  const read = fromManifest(doc);
  useSourceStore.setState({ sources: {} });
  useSourceStore.getState().put('text', {
    ref: doc.sources[0],
    state: 'ready',
    value: { text: 'x' },
    size: 1,
  });
  useChainsStore.getState().loadRead(chainsOf(doc.chains));
  useSheetsStore.getState().loadAll(read.sheets, 'sheet-1');
  resetHistory();
}

export const ROUTES: Route[] = [
  { delay: 0, beside: false, stall: 0, work: 0 },
  { delay: 4, beside: false, stall: 0, work: 8 },
  { delay: 4, beside: true, stall: 0, work: 8 },
  { delay: 40, beside: false, stall: 400, work: 60 },
  { delay: 40, beside: true, stall: 400, work: 60 },
];

/** The clock goes on a millisecond at a time, and all that a timer leads to is done before the next */
export async function wait(ms: number): Promise<void> {
  for (let k = 0; k < ms; k++) {
    jest.advanceTimersByTime(1);
    for (let turn = 0; turn < 30; turn++) await Promise.resolve();
  }
}

/** Long after the last message: what asks again by itself has done it too */
export async function settled(transport: ModelTransport): Promise<void> {
  for (let quiet = 0, k = 0; quiet < 3 && k < 400; k++) {
    await wait(50);
    quiet = transport.quiet && !runtime.working ? quiet + 1 : 0;
  }
  await wait(1200);
}
