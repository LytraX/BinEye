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

const SAYS = 'The engine stopped twice at the same node';
const SAYS_OF_MORE = 'The engine stopped twice at the same nodes';

const STOPS = 'The engine stops at this node';
const ROWS = Array.from({ length: 9 }, (_, k) => `r${k}`);
const input = { id: 'in', type: 'input', ...at, source: 'text' };

/** Two rows from one input: `a0` and `a1` after it, and `b`; on the last sheet nine of one node each */
const manifest = {
  ...{ tool: 'bitsmixer', version: 1, id: `doc-${'0'.repeat(32)}` },
  sheets: [
    ...['sheet-1', 'sheet-2'].map(id => ({
      ...{ id, displayName: id, zoom: 1, pan: at },
      nodes: [input, xor('a0', '01'), xor('b', '03'), op('a1', 'hash.sha2.digest')],
      edges: [wire('in.out', 'a0.in'), wire('a0.out', 'a1.in'), wire('in.out', 'b.in')],
    })),
    {
      ...{ id: 'sheet-9', displayName: 'nine', zoom: 1, pan: at },
      nodes: [input, ...ROWS.map((id, k) => xor(id, `1${k}`))],
      edges: ROWS.map(id => wire('in.out', `${id}.in`)),
    },
  ],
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
      {['a0', 'a1', 'b', ...ROWS].map(id => (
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

it('says it at that node alone, and that the one behind it has no value for it', async () => {
  await key('a0', DEADLY_KEY);
  expect(strip('a0')).toContain(STOPS);
  expect(strip('a1')).toMatch(/^no value: .*xor.* failed$/i);
  expect(isThere('b')).toBe(true);
  await key('a0', '05');
  expect([strip('a0'), strip('a1')].join()).not.toMatch(/stops|failed|working/);
});

it('says it in place of the error that the node behind it had before', async () => {
  // The last status that the engine gave before it ended
  const error = { key: 'nodes.noInput', values: {} };
  const stop = useEngineStore.subscribe(({ problem }) => {
    if (!problem) return;
    stop();
    useEngineStore.setState({ status: { a1: { state: 'error', error } } });
  });
  await key('a0', DEADLY_KEY);
  expect(strip('a1')).toMatch(/^no value: .*xor.* failed$/i);
  await key('a0', '05');
  expect(isThere('a1')).toBe(true);
});

it.each([
  ['one', ['r4']],
  ['two', ['r2', 'r7']],
  ['the first and the last', ['r0', 'r8']],
])(
  'gives every other of nine rows its result beside %s that ends the engine',
  async (_, causes) => {
    const shown = () => ROWS.filter(isThere);
    const saying = () => ROWS.filter(id => strip(id).includes(STOPS));
    act(() => useSheetsStore.getState().select('sheet-9'));
    await pass(1500);
    expect(shown()).toEqual(ROWS);
    const before = engines();
    act(() =>
      causes.forEach(id => useSheetStore.getState().setParam(id, 'key', { hex: DEADLY_KEY }))
    );
    await pass(3000);
    expect(saying()).toEqual(causes);
    expect(shown()).toEqual(ROWS.filter(id => !causes.includes(id)));
    // The first engine stops with all it was asked, then one at each cause
    expect(engines() - before).toBeLessThanOrEqual(1 + causes.length);
    const says = (count: number) => (count > 1 ? SAYS_OF_MORE : SAYS) + 'Try again';
    expect(notice()).toBe(says(causes.length));
    await key(causes[0], '21');
    expect(saying()).toEqual(causes.slice(1));
    expect(notice()).toBe(causes.length > 1 ? says(causes.length - 1) : '');
    for (const id of causes) await key(id, '22');
    expect([shown(), saying(), notice()]).toEqual([ROWS, [], '']);
  }
);

/** All that is said in turn for a while: whether the notice is there, and the strips of `a0`, `a1` and `b` */
async function saidFor(ms: number) {
  const said: { at: number; says: string }[] = [];
  for (let at = 0; at < ms; at += 10) {
    const says = [notice() ? 'notice' : 'none', strip('a0'), strip('a1'), strip('b')].join(' | ');
    if (said.at(-1)?.says !== says) said.push({ at, says });
    await pass(10);
  }
  return said;
}

it('goes on saying it while it ends the next engine after a Run of the user', async () => {
  await key('a0', DEADLY_KEY);
  act(() => runtime.run('b'));
  expect(await saidFor(1500)).toHaveLength(1);
  expect(strip('a0')).toContain(STOPS);
});

it('works for half a second at least when the user tries again, and says it once more', async () => {
  await key('a0', DEADLY_KEY);
  const before = engines();
  const b = strip('b');
  const stops = ['notice', strip('a0'), strip('a1'), b].join(' | ');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  const said = await saidFor(2000);
  expect(said.map(s => s.says)).toEqual([`none | working… | working… | ${b}`, stops]);
  expect(said[1].at).toBeGreaterThanOrEqual(490);
  expect(said[1].at).toBeLessThan(1000);
  expect(engines() - before).toBeLessThanOrEqual(2);
});

it('works for as long when what is tried again has its result', async () => {
  await key('a0', DEADLY_KEY);
  mockTransport.isSafe = true;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  const said = await saidFor(2000);
  mockTransport.isSafe = false;
  expect(said[0].says).toMatch(/^none \| working… \| working… \|/);
  expect(said[1].at).toBeGreaterThanOrEqual(490);
  expect(
    said
      .slice(1)
      .map(s => s.says)
      .join()
  ).not.toMatch(/working|notice|stops/);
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

it('keeps an old result dimmed when everything is asked again before the engine takes the change', async () => {
  const command = mockTransport.command.bind(mockTransport);
  let take: () => void = () => undefined;
  mockTransport.command = async cmd => {
    if (cmd.cmd === 'edit') await new Promise<void>(resolve => (take = resolve));
    return command(cmd);
  };
  const isOld = () =>
    document.querySelector('[data-bm-result-node="a0"]')?.hasAttribute('data-bm-old');
  act(() => useSheetStore.getState().setParam('a0', 'key', { hex: '77' }));
  await pass(500);
  expect(isOld()).toBe(true);
  act(() => runtime.refreshAll());
  await pass(200);
  expect([isThere('a0'), isOld()]).toEqual([true, true]);
  mockTransport.command = command;
  take();
  await pass(1500);
  expect([isThere('a0'), isOld()]).toEqual([true, false]);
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
