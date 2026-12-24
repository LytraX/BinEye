/** Working with several nodes, on the calculator's own page */
import '@i18n';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  barButton,
  barOfSeveral,
  boxSelects,
  dragMovesOrSelects,
  dragsSeveral,
  expectBlockOnEvery,
  menuOfSeveral,
  nodeElement,
  pressBar,
  setUpPage,
} from '@features/node-canvas/canvas/several-nodes-test-utils';
import { framesOnSheet } from '@features/node-canvas/frames/frames-test-utils';
import type { CalculatorSheetV2 } from '@shared/format/words';
import { NODE_MODELS } from '@shared/tools/words/node-types/models';
import type { NodeKindModel } from '@shared/tools/words/node-types/model-types';
import { createCalculatorSheet } from '@shared/tools/words/edit/sheets';
import {
  applyHistory,
  flushHistory,
  openDocument,
  setActiveSheet,
  useCalculatorStore,
  useDocumentStore,
} from '@/words/stores';
import { getCalculatorFrames } from '@/words/stores/calculator-store';
import { setCalculatorSetting, useWordsSettingsStore } from '@/words/stores/words-settings';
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
dragMovesOrSelects(three, {
  get: () => useWordsSettingsStore.getState().sheets.calculator.dragLock,
  set: moves => setCalculatorSetting('dragLock', moves),
});
menuOfSeveral(three);
const settle = () => act(() => flushHistory());
framesOnSheet(() => ({ ...three(), frames: getCalculatorFrames, actions: store, settle }));
barOfSeveral(three, ['Select connected', 'Frame', 'Delete', 'Clear the selection']);

it('the bar selects what the selected nodes are wired to', () => {
  three().wire();
  act(() => store().setSelected(['n', 'add']));
  pressBar('connected');
  expect([...store().selected].sort()).toEqual(['add', 'dot', 'n']);
  expect(barButton('connected')).toHaveAttribute('aria-disabled', 'true');
});

it('every kind of node offers the same for a selection it is in', () => {
  const kinds = Object.values(NODE_MODELS) as NodeKindModel[];
  const at = { x: 900, y: 100 };
  const nodes = kinds.map(({ kind, ...model }) => ({
    node: model.create(at, kind === 'number' ? { refId: null } : { operation: 'bitwise-and' }),
    kind,
  }));
  const unknown = { id: 'later', type: 'monitor', monitorType: 'graph', ...at };
  act(() => {
    for (const { node } of nodes) store().addNode(node);
    useDocumentStore.setState(state => ({
      sheets: {
        ...state.sheets,
        calc: { ...sheet(), nodes: [...sheet().nodes, unknown] } as never,
      },
    }));
  });
  const all = [
    ...nodes.map(({ node, kind }) => ({ id: node.id, kind })),
    { id: 'later', kind: '?' },
  ];
  expectBlockOnEvery(all, 'add', [
    'Select connected nodes, Nothing to add (greyed)',
    'Frame',
    'Delete the selected nodes',
  ]);
});
