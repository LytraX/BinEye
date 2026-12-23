/** What draws the calculator's monitor sidebar again, on a sheet of 200 nodes: React's Profiler says */
import '@i18n';
import { Profiler, type ComponentProps } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { setUpPage } from '@features/node-canvas/canvas/several-nodes-test-utils';
import type { MonitorSidebarPanel as Panel } from '@features/node-canvas/monitor-sidebar/monitor-sidebar';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import { openDocument, setActiveSheet, useCalculatorStore, useDocumentStore } from '@/words/stores';
import { setMonitorsSetting } from '@/words/stores/words-settings';
import { Surface } from '@/words/features/surface/surface';
import type { MonitorView as View } from './monitor-view';

jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
// It measures the page with Vite's `import.meta`
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

const mockDraws = { panel: 0, view: 0 };
jest.mock('@features/node-canvas/monitor-sidebar/monitor-sidebar', () => {
  const actual = jest.requireActual<{ MonitorSidebarPanel: typeof Panel }>(
    '@features/node-canvas/monitor-sidebar/monitor-sidebar'
  );
  return {
    ...actual,
    MonitorSidebarPanel: (props: ComponentProps<typeof Panel>) => (
      <Profiler id="panel" onRender={() => void mockDraws.panel++}>
        <actual.MonitorSidebarPanel {...props} />
      </Profiler>
    ),
  };
});
jest.mock('./monitor-view', () => {
  const { MonitorView } = jest.requireActual<{ MonitorView: typeof View }>('./monitor-view');
  return {
    MonitorView: (props: ComponentProps<typeof View>) => (
      <Profiler id="view" onRender={() => void mockDraws.view++}>
        <MonitorView {...props} />
      </Profiler>
    ),
  };
});

const store = () => useCalculatorStore.getState();
const nodes = () => (useDocumentStore.getState().sheets.big as { nodes: { x: number }[] }).nodes;
const drawsOf = (change: () => void) => {
  mockDraws.panel = 0;
  mockDraws.view = 0;
  act(change);
  return { ...mockDraws };
};

beforeAll(() => {
  setUpPage();
  // A view is drawn once its place has a size, which jsdom gives nothing
  for (const name of ['clientWidth', 'clientHeight'])
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => 480 });
});
afterAll(() => jest.restoreAllMocks());

it('a node moved and another node’s value draw nothing; the monitor’s own value draws its view', async () => {
  const pairs = Array.from({ length: 100 }, (_, i) => i);
  openDocument({
    tool: 'words',
    version: 2,
    sheets: [
      {
        ...createCalculatorSheet('big', 'Big'),
        nodes: pairs.flatMap(i => [
          {
            id: `n${i}`,
            type: 'number',
            refId: null,
            int: BigInt(i),
            intResolution: 32,
            signMap: {},
            x: 0,
            y: i * 200,
          },
          { id: `m${i}`, type: 'monitor', monitorType: 'number', x: 400, y: i * 200 },
        ]),
        edges: pairs.map(i => ({
          id: `e${i}`,
          from: { node: `n${i}`, port: 'output' },
          to: { node: `m${i}`, port: 'input' },
        })),
      },
    ],
  } as never);
  act(() => setActiveSheet('big'));
  act(() => setMonitorsSetting('open', true));
  render(
    <MemoryRouter>
      <main>
        <Surface />
      </main>
    </MemoryRouter>
  );
  const view = () => document.querySelector('[data-words-monitor-view]');
  await waitFor(() => expect(document.getElementById('calc-node-m7')).toBeInTheDocument());
  act(() => store().select('m7', false));
  await waitFor(() => expect(view()).toHaveTextContent('7'));

  const none = { panel: 0, view: 0 };
  const x = nodes()[0].x;
  expect(drawsOf(() => store().updateNodePosition('n0', 40, 60))).toEqual(none);
  expect(nodes()[0].x).not.toBe(x);
  // The monitor in the tab, and the node that feeds it
  expect(drawsOf(() => store().updateNodePosition('m7', 40, 60))).toEqual(none);
  expect(drawsOf(() => store().updateNodePosition('n7', 40, 60))).toEqual(none);
  expect(drawsOf(() => store().setNumberNodeValue('n8', 99n))).toEqual(none);

  const own = drawsOf(() => store().setNumberNodeValue('n7', 123n));
  expect(view()).toHaveTextContent('123');
  expect(own.view).toBeGreaterThan(0);
  // The Profiler of the panel counts what its view draws; the tabs draw nothing of their own
  expect(own.panel).toBe(own.view);
});
