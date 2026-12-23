/** Working with several nodes, on the calculator's own page */
import '@i18n';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  boxSelects,
  dragsSeveral,
  menuOfSeveral,
  nodeElement,
  setUpPage,
} from '@features/node-canvas/canvas/several-nodes-test-utils';
import type { CalculatorSheetV2 } from '@shared/format/words';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import {
  applyHistory,
  flushHistory,
  openDocument,
  setActiveSheet,
  useCalculatorStore,
  useDocumentStore,
} from '@/words/stores';
import { Surface } from '@/words/features/surface/surface';

jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
// It measures the page with Vite's `import.meta`
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

const store = () => useCalculatorStore.getState();
const sheet = () => useDocumentStore.getState().sheets.calc as CalculatorSheetV2;

beforeAll(setUpPage);
afterAll(() => jest.restoreAllMocks());

beforeEach(async () => {
  openDocument({
    tool: 'words',
    version: 2,
    sheets: [
      {
        ...createCalculatorSheet('calc', 'Calculator A'),
        nodes: [
          { id: 'add', type: 'operation', operation: 'add', inputCount: 2, x: 0, y: 100 },
          { id: 'dot', type: 'reroute', angleIn: 180, angleOut: 0, x: 300, y: 100 },
          {
            id: 'n',
            type: 'number',
            refId: null,
            int: 5n,
            intResolution: 8,
            signMap: {},
            x: 600,
            y: 100,
          },
        ],
      },
    ],
  } as never);
  act(() => setActiveSheet('calc'));
  render(
    <MemoryRouter>
      <main>
        <Surface />
      </main>
    </MemoryRouter>
  );
  await waitFor(() => expect(nodeElement('n')).toBeInTheDocument());
});

const three = () => ({
  a: 'add',
  b: 'dot',
  c: 'n',
  nodes: () => sheet().nodes,
  selected: () => store().selected,
  order: () => store().nodeZIndexStack,
  history(direction: 'undo' | 'redo') {
    act(() => flushHistory());
    act(() => void applyHistory(direction));
  },
  remove: (id: string) => store().removeNode(id),
  wire: () => act(() => store().connectNodes('add', 'output', 'dot', 'in')),
});
dragsSeveral(three);
boxSelects(three);
menuOfSeveral(three);
