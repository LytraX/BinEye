/** What the rows and the Reports show after edits that end before, or while, the engine hears of them */
import { renderHook, waitFor } from '@testing-library/react';
import '@i18n';
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { REPORT_HTML, reportPortId } from '@shared/tools/bitsmixer/projection/report-markdown';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { ModelTransport, valueIn } from './engine-model-test-utils';
import { projectGraph } from './graph-glue';
import { useRuntimeReport } from './report-runtime';
import { runtime } from './runtime';

const mockTransport = new ModelTransport(new Rng(1));
const mockClient = new BmClient(mockTransport);
jest.mock('./engine-client', () => ({
  engineClient: () => Promise.resolve(mockClient),
  isEngineOffline: () => false,
}));
jest.mock('@/bitsmixer/features/document/document', () => ({
  documents: { host: 'web', docId: 'test-doc' },
}));

const at = { x: 0, y: 0 };
const REPORT = {
  ...{ id: 'report', kind: 'monitor.report', ...at, width: 840, height: 380, mode: 'split' },
  ...{ text: '${a}', syntax: 'dollar', slots: [{ name: 'a' }], images: [] },
} as unknown as BmUiNode;
const sheet = () => useSheetStore.getState();
const text = (bytes: Uint8Array | undefined) => bytes && new TextDecoder().decode(bytes);
const row = () => text(useEngineStore.getState().results.a?.head);
/** What an engine that has only this sheet gives for `a` */
const fresh = () => valueIn(projectGraph(currentSheet()), 'a');
const settled = () => waitFor(() => expect(mockTransport.quiet && !runtime.working).toBe(true));

/** `in` → `a`, and what `a` feeds: its values are there, and nothing runs */
async function open(nodes: unknown[] = [], edges: BmEdge[] = []): Promise<void> {
  useSheetStore.setState({
    nodes: [
      { id: 'in', kind: 'input.number', ...at, text: '42', bits: 8, signed: false },
      { id: 'a', kind: 'op', op: 'bits.logic.xor', ...at, params: { key: { hex: '01' } } },
      ...nodes,
    ] as BmUiNode[],
    edges: [{ from: { node: 'in', port: 'out' }, to: { node: 'a', port: 'in' } }, ...edges],
    loads: sheet().loads + 1,
  });
  resetHistory();
  runtime.start();
  await waitFor(() => expect({ bytes: row() }).toEqual(fresh()));
  await settled();
}

it('asks again for a node deleted and put back before the engine heard of it', async () => {
  await open();
  const command = jest.spyOn(mockTransport, 'command');
  sheet().removeNode('a');
  flushHistory();
  applyHistory('undo');
  expect(row()).toBeUndefined();
  await waitFor(() => expect({ bytes: row() }).toEqual(fresh()));
  // An edit would have the rows asked again by itself
  expect(command.mock.calls.filter(([cmd]) => cmd.cmd === 'edit')).toEqual([]);
});

it('a Report goes on after a Cancel when what it reads is changed, and so does what reads it', async () => {
  await open(
    [
      REPORT,
      { id: 'after', kind: 'op', op: 'bits.logic.xor', ...at, params: { key: { hex: '01' } } },
    ],
    [
      { from: { node: 'a', port: 'out' }, to: { node: 'report', port: reportPortId('a') } },
      { from: { node: 'report', port: REPORT_HTML }, to: { node: 'after', port: 'in' } },
    ]
  );
  const { result } = renderHook(() => useRuntimeReport('report', sheet().loads));
  const slot = () => {
    const value = result.current.values.get('a');
    return value && 'bytes' in value ? text(value.bytes) : undefined;
  };
  await waitFor(() => expect({ bytes: slot() }).toEqual(fresh()));
  await settled();
  runtime.cancel('a');
  const cancelled = () => useEngineStore.getState().cancelled;
  expect(cancelled()).toMatchObject({ a: true, report: true, after: true });
  sheet().setParam('a', 'key', { hex: '02' });
  // At once: a status that comes later can end a Cancel too, but needn't come
  expect(cancelled()).toEqual({});
  await waitFor(() => expect({ bytes: slot() }).toEqual(fresh()));
});
