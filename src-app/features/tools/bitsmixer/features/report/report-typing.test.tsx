/**
 * What a keystroke in a Report redraws: not its slot views, and the runtime's values stay the
 * same snapshot
 */
import '@i18n';
import { act, render, renderHook } from '@testing-library/react';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { projectGraph } from '@/bitsmixer/engine/graph-glue';
import { ReportRuntime, useRuntimeReport } from '@/bitsmixer/engine/report-runtime';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { ReportMonitorView } from './report-monitor-node';

let mockDraws = 0;
jest.mock('../nodes/hex-monitor-node', () => ({
  HexMonitorView: jest.requireActual<typeof import('react')>('react').memo(() => {
    mockDraws++;
    return <div data-hex />;
  }),
}));
jest.mock('@/bitsmixer/engine/runtime', () => ({
  runtime: { ensureClient: () => Promise.resolve({ request: jest.fn() }) },
}));

const sheet = useSheetStore.getState;
const size = { width: 840, height: 380, resizing: false };

function setup() {
  sheet().reset();
  const src = sheet().addNode({ kind: 'input.number' }, { x: 0, y: 0 });
  const id = sheet().addNode({ kind: 'monitor.report' }, { x: 0, y: 0 });
  sheet().editReport(
    id,
    { text: 'a\n\n${n | view=hex}' },
    { name: 'n', from: { node: src, port: 'out' } }
  );
  const node = () => sheet().nodes.find(n => n.id === id) as ReportNode;
  return { id, node };
}

/** A runtime whose reads never answer: its values stay waiting */
function runtimeOver() {
  const answer = { result: new Promise<never>(() => undefined), cancel: jest.fn() };
  const runtime = new ReportRuntime(
    () => Promise.resolve({ request: () => answer } as unknown as BmClient),
    jest.fn()
  );
  const project = async () => {
    runtime.project(
      projectGraph(currentSheet()),
      currentSheet(),
      {},
      'tab',
      '',
      useSheetStore.getState().loads
    );
    await Promise.resolve();
  };
  return { runtime, project };
}

function Drawn({ id }: { id: string }) {
  const node = useSheetStore(s => s.nodes.find(n => n.id === id)) as ReportNode;
  return <ReportMonitorView node={node} place="node" size={size} />;
}

it('draws no slot view again while the text around it is typed', async () => {
  const { id, node } = setup();
  const { runtime, project } = runtimeOver();
  await act(project);
  render(<Drawn id={id} />);
  const first = mockDraws;
  expect(first).toBeGreaterThan(0);
  for (const typed of ['ab', 'abc', 'abcd'])
    await act(async () => {
      sheet().editReport(id, { text: typed + '\n\n${n | view=hex}' });
      await project();
    });
  expect(mockDraws).toBe(first);
  // Its own settings changed: drawn again
  await act(async () => {
    sheet().editReport(id, { text: 'abcd\n\n${n | view=hex, height=300}' });
    await project();
  });
  expect(node().text).toContain('height=300');
  expect(mockDraws).toBeGreaterThan(first);
  runtime.dispose();
});

it('keeps the values it publishes while only the text changes', async () => {
  const { id, node } = setup();
  const { runtime, project } = runtimeOver();
  const { result } = renderHook(() => useRuntimeReport(id, useSheetStore.getState().loads));
  await act(project);
  const published = result.current;
  expect(published.views.size).toBe(1);
  await act(async () => {
    sheet().editReport(id, { text: node().text.replace('a', 'abc') });
    await project();
  });
  expect(result.current).toBe(published);
  runtime.dispose();
});

it('says that a slot is cancelled until its node runs again', async () => {
  const { id } = setup();
  const src = sheet().nodes[0].id;
  sheet().editReport(id, { text: 'It is ${n} now' });
  const { runtime, project } = runtimeOver();
  await act(project);
  const { container } = render(<Drawn id={id} />);
  expect(container).toHaveTextContent('It is Waiting… now');
  await act(async () => {
    runtime.cancel([src]);
    await Promise.resolve();
  });
  expect(container).toHaveTextContent('It is Cancelled now');
  // A sync in between keeps it so
  await act(project);
  expect(container).toHaveTextContent('It is Cancelled now');
  await act(async () => {
    runtime.run([src]);
    await Promise.resolve();
  });
  expect(container).toHaveTextContent('It is Waiting… now');
  runtime.dispose();
});
