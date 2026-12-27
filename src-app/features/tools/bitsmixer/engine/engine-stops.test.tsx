/**
 * The sheet when a node of it ends each engine: what it says, what it shows of the other nodes, and what
 * brings it back. The page's own code runs on a model of the engine (engine-model-test-utils.ts).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import { retrying } from '@/bitsmixer/features/save/steady-reads';
import { EngineNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/engine-notice';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { DEADLY_KEY, ModelTransport } from './engine-model-test-utils';
import { at, chain, op, openManifest, wait, wire, xor } from './model-sheet-test-utils';
import { runtime } from './runtime';

const mockTransport = new ModelTransport(new Rng(3));
const mockClient = new BmClient(mockTransport, { waitsAfterStops: true });
// React takes its timers as it loads: they are the clock's of this test too
jest.mock('scheduler', () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  return jest.requireActual<object>('scheduler');
});
jest.mock('./engine-client', () => ({
  engineClient: () => Promise.resolve(mockClient),
  engineHost: () => 'web',
  webMultiThreaded: () => false,
  isEngineOffline: () => false,
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { host: 'web', docId: 'test-doc' },
}));

const SAYS = 'The engine stopped twice in a row. Results come back once it runs again';

/** Two rows from one input: `a0` and `a1` after it, and `b` */
const manifest = {
  ...{ tool: 'bitsmixer', version: 1, id: `doc-${'0'.repeat(32)}` },
  sheets: ['sheet-1', 'sheet-2'].map(id => ({
    ...{ id, displayName: id, zoom: 1, pan: at },
    nodes: [
      { id: 'in', type: 'input', ...at, source: 'text' },
      ...[xor('a0', '01'), xor('b', '03')],
      op('a1', 'hash.sha2.digest'),
    ],
    edges: [wire('in.out', 'a0.in'), wire('a0.out', 'a1.in'), wire('in.out', 'b.in')],
  })),
  sources: [{ id: 'text', kind: 'data', kindVersion: 1, mode: 'inline', form: 'text', value: 'x' }],
  chains: [chain],
} as unknown as ManifestDoc;

const pass = (ms: number) => act(() => wait(ms));
const key = async (node: string, hex: string) => {
  act(() => useSheetStore.getState().setParam(node, 'key', { hex }));
  await pass(1500);
};
const strip = (node: string) =>
  document.querySelector(`[data-bm-result-node="${node}"]`)?.textContent ?? '';
const notice = () => screen.queryByRole('status')?.textContent ?? '';
const isThere = (node: string) => useEngineStore.getState().results[node]?.state === 'done';
const engines = () => mockTransport.engine;

beforeEach(async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  render(
    <>
      <EngineNotice />
      {['a0', 'a1', 'b'].map(id => (
        <ResultStrip key={id} nodeId={id} opId="bits.logic.xor" />
      ))}
    </>
  );
  runtime.start();
  act(() => openManifest(manifest));
  await pass(1500);
  expect([notice(), isThere('a1'), isThere('b')]).toEqual(['', true, true]);
});
afterEach(cleanup);
afterAll(() => jest.useRealTimers());

it('says it after two engines and starts no other, though another node has its answer each time', async () => {
  const before = engines();
  await key('a0', DEADLY_KEY);
  expect(engines() - before).toBe(1);
  expect(notice()).toContain(SAYS);
  expect(isThere('b')).toBe(true);
  // A minute later it's as it was
  await pass(60_000);
  expect(engines() - before).toBe(1);
  expect(notice()).toContain(SAYS);
});

it('shows it in a strip without a value, in place of one that goes on working', async () => {
  await key('a0', DEADLY_KEY);
  expect(strip('a1')).not.toContain('working');
  expect(strip('a1')).toContain(SAYS);
});

it('brings the results back once the value is another one', async () => {
  await key('a0', DEADLY_KEY);
  await key('a0', '02');
  expect([notice(), isThere('a0'), isThere('a1'), isThere('b')]).toEqual(['', true, true, true]);
});

it('tries once more when another node changes, and has that one’s result', async () => {
  await key('a0', DEADLY_KEY);
  const before = engines();
  const old = strip('b');
  await key('b', '07');
  expect(strip('b')).not.toBe(old);
  expect(isThere('b')).toBe(true);
  expect(engines() - before).toBeLessThanOrEqual(2);
  expect(notice()).toContain(SAYS);
});

it('tries again when the user asks, by the notice or by Run', async () => {
  await key('a0', DEADLY_KEY);
  let before = engines();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await pass(1500);
  expect(engines() - before).toBeGreaterThan(0);
  expect(engines() - before).toBeLessThanOrEqual(2);
  expect(notice()).toContain(SAYS);
  before = engines();
  act(() => runtime.run('a0'));
  await pass(1500);
  expect(engines() - before).toBeGreaterThan(0);
  expect(engines() - before).toBeLessThanOrEqual(2);
  expect(notice()).toContain(SAYS);
});

it('goes on with the rest once the node is cancelled, and ends again with its Run', async () => {
  await key('a0', DEADLY_KEY);
  act(() => runtime.cancel('a0'));
  await key('b', '08');
  expect(notice()).toBe('');
  expect(isThere('b')).toBe(true);
  expect(strip('a0')).toContain('Cancelled');
  act(() => runtime.run('a0'));
  await pass(1500);
  expect(notice()).toContain(SAYS);
});

it('is over with the node, and on another sheet', async () => {
  await key('a0', DEADLY_KEY);
  act(() => useSheetsStore.getState().select('sheet-2'));
  await pass(1500);
  expect([notice(), isThere('a1'), isThere('b')]).toEqual(['', true, true]);
  act(() => useSheetsStore.getState().select('sheet-1'));
  await pass(1500);
  expect(notice()).toContain(SAYS);
  act(() => useSheetStore.getState().removeNode('a0'));
  await pass(1500);
  expect([notice(), isThere('b')]).toEqual(['', true]);
});

it('reads for a save or a copy meanwhile, and gives up what ends the engine', async () => {
  await key('a0', DEADLY_KEY);
  const client = await runtime.ensureClient({ now: true });
  const read = (node: string) => retrying(() => client.request(node, undefined, 0, 8).result);
  const got = { b: '', a1: '' };
  void read('b').then(w => (got.b = `${w.bytes.length} bytes`));
  void read('a1').catch((error: unknown) => (got.a1 = String(error)));
  const before = engines();
  await pass(3000);
  expect(got.b).toBe('8 bytes');
  expect(got.a1).toContain('BmError');
  expect(engines() - before).toBeLessThanOrEqual(2);
});
