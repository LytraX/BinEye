/** Working with several nodes, on BitsMixer's own sheet */
import '@i18n';
import { act, createEvent, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import {
  barButton,
  barOfSeveral,
  boxSelects,
  click,
  dragMovesOrSelects,
  dragsSeveral,
  expectBlockOnEvery,
  gripOf,
  pressKey,
  menuOfSeveral,
  moveMouse,
  nodeElement,
  press,
  pressBar,
  release,
  setUpPage,
} from '@features/node-canvas/canvas/several-nodes-test-utils';
import { framesOnSheet } from '@features/node-canvas/frames/frames-test-utils';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import { hashChain } from '@shared/format/bitsmixer/chains';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useEditorPlaces } from '@/bitsmixer/features/input-editor/editor-place';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { goTo, openInstance, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { onNodeSelect, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { BitsMixerSheet } from './bitsmixer-sheet';
import { sheetFrames } from './shown-sheet';

jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
// It measures the page with Vite's `import.meta`
jest.mock('./export-sheet', () => ({ saveShownSheet: jest.fn() }));
jest.mock('@/bitsmixer/engine/engine-client', () => ({
  ...jest.requireActual<object>('@/bitsmixer/engine/engine-client'),
  engineClient: () => new Promise(() => undefined),
}));
const mockOpened: string[][] = [];
jest.mock('@/bitsmixer/engine/files', () => ({
  ...jest.requireActual<object>('@/bitsmixer/engine/files'),
  openFileInto: (node: string, { name }: { name: string }) => {
    mockOpened.push([node, name]);
    return Promise.resolve(null);
  },
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

const sheet = useSheetStore.getState;
const add = (node: NewNode, x: number) => sheet().addNode(node, { x, y: 100 });

let hex: string;
let op: string;
let dot: string;

beforeAll(() => {
  setUpPage();
  registerOpTexts();
});
afterAll(() => jest.restoreAllMocks());

beforeEach(() => {
  useEditorPlaces.setState({ at: {} });
  useSourceStore.getState().reset();
  const empty = {
    nodes: [],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    hideSpeedNotes: false,
    frames: [],
  };
  useSheetsStore.getState().loadAll(
    [
      { id: 'a', displayName: 'First', ...empty },
      { id: 'b', displayName: 'Second', ...empty },
    ],
    'a'
  );
  op = add({ kind: 'op', op: 'encode.base64.encode' }, 0);
  dot = add({ kind: 'reroute' }, 200);
  hex = add({ kind: 'input', mode: 'hex' }, 400);
  flushHistory();
  render(
    <MemoryRouter>
      <main>
        <NodeCanvasEngineProvider>
          <BitsMixerSheet />
        </NodeCanvasEngineProvider>
      </main>
    </MemoryRouter>
  );
});

const three = () => ({
  a: op,
  b: dot,
  c: hex,
  nodes: () => sheet().nodes,
  selected: () => sheet().selected,
  order: () => sheet().zStack,
  history(direction: 'undo' | 'redo') {
    act(() => flushHistory());
    act(() => void applyHistory(direction));
  },
  remove: (id: string) => sheet().removeNode(id),
  wire: () => act(() => sheet().connect({ node: op, port: 'out' }, { node: dot, port: 'in' })),
});
dragsSeveral(three);
boxSelects(three);
dragMovesOrSelects(three, {
  get: () => useBmSettings.getState().sheet.dragLock,
  set: moves => useBmSettings.getState().setSheetSetting('dragLock', moves),
});
menuOfSeveral(three);
const settle = () => act(() => flushHistory());
framesOnSheet(sheetFrames, () => ({ ...three(), settle }));
barOfSeveral(three, [
  'Collapse into a chain',
  'Save to library…',
  'Bypass',
  'Frame',
  'Delete',
  'Clear the selection',
]);

it.each([undefined, 'panel', 'window'] as const)(
  'a file dropped on an Input goes into it, wherever it’s edited (%s)',
  async place => {
    act(() => useEditorPlaces.setState({ at: place ? { [hex]: place } : {} }));
    mockOpened.length = 0;
    const dataTransfer = { types: ['Files'], files: [new File(['x'], 'a.bin')], items: [] };
    const area = nodeElement(hex).querySelector('textarea') as Element;
    for (const type of ['dragOver', 'drop'] as const) {
      // jsdom's drag events have no place
      const event = createEvent[type](area, { dataTransfer });
      Object.defineProperties(event, { clientX: { value: 420 }, clientY: { value: 150 } });
      fireEvent(area, event);
    }
    await waitFor(() => expect(mockOpened).toEqual([[hex, 'a.bin']]));
    expect(sheet().nodes.map(node => node.id)).toEqual([op, dot, hex]);
  }
);

it('Bypass on the bar goes on and off, and the selection and its keys stay', () => {
  act(() => void sheet().addNode({ kind: 'op', op: 'bytes.order.reverse' }, { x: 700, y: 100 }));
  const other = sheet().nodes[3].id;
  const bypassed = () => sheet().nodes.map(node => node.kind === 'op' && !!node.bypass);
  click(gripOf(op));
  click(gripOf(other), { shiftKey: true });
  pressBar('bypass');
  expect(bypassed()).toEqual([true, false, false, true]);
  expect(barButton('bypass').ariaLabel).toBe('Turn on');
  expect(sheet().selected).toEqual([op, other]);
  pressKey('b', { altKey: true, code: 'KeyB' });
  expect(bypassed()).toEqual([false, false, false, false]);
  expect(barButton('bypass').ariaLabel).toBe('Bypass');
  pressKey('Delete');
  expect(sheet().nodes.map(node => node.id)).toEqual([dot, hex]);
});

it('the bar collapses the selection, and one chain has no bar', () => {
  click(gripOf(op));
  click(gripOf(hex), { shiftKey: true });
  pressBar('collapse');
  act(() => goTo(0));
  expect(sheet().nodes.map(node => node.kind)).toEqual(['chain', 'reroute']);
  click(gripOf(sheet().nodes[0].id));
  expect(sheet().selected).toHaveLength(1);
  expect(document.querySelector('[data-selection-bar]')).toBeNull();
});

it('the bar offers to save the selection, and leaves the sheet as it is', () => {
  click(gripOf(op));
  click(gripOf(hex), { shiftKey: true });
  const before = sheet().nodes;
  pressBar('save');
  expect(useDialogStore.getState()).toMatchObject({ open: true });
  expect(sheet().nodes).toBe(before);
  act(() => useDialogStore.getState().closeDialog());
});

it('what the bar can’t do is greyed, and a press on it does nothing', () => {
  act(() => void add({ kind: 'monitor.hex' }, 700));
  click(gripOf(dot));
  click(gripOf(sheet().nodes[3].id), { shiftKey: true });
  for (const id of ['collapse', 'save', 'bypass']) {
    expect(barButton(id)).toHaveAttribute('aria-disabled', 'true');
    pressBar(id);
  }
  expect(sheet().nodes).toHaveLength(4);
  expect(useDialogStore.getState().open).toBe(false);
  expect(useDocStore.getState().message).toBeNull();
  expect(barButton('delete')).not.toHaveAttribute('aria-disabled');
});

it('every kind of node offers the same for a selection it is in', () => {
  const kinds = ['file', 'input', 'input.number', 'input.list', 'reroute', 'tree'];
  const views = ['hex', 'text', 'tree', 'check', 'entropy', 'diff', 'report', 'image'];
  act(() => {
    for (const kind of [...kinds, ...views.map(view => `monitor.${view}`)])
      add({ kind } as NewNode, 700);
    add({ kind: 'op', op: 'encode.base64.encode' }, 700);
    const raw = { id: 'n99', type: 'monitor', monitorType: 'graph', x: 0, y: 0 };
    const opaque = { id: 'n99', kind: 'opaque', x: 700, y: 100, raw } as unknown as BmUiNode;
    const chain = { ...passing(), id: `ch-${'1'.repeat(32)}` };
    const definition = { ...chain, hash: hashChain(chain) };
    const instance = { id: 'n98', kind: 'chain', definition, params: {}, x: 700, y: 100 };
    const chainRaw = { id: 'n98', type: 'chain', chain: chain.id, hash: definition.hash };
    useChainsStore.getState().setVersions({ versions: [definition], bases: {} });
    useSheetStore.setState({
      nodes: [
        ...sheet().nodes,
        opaque,
        { ...instance, raw: { ...chainRaw, params: {} } } as unknown as BmUiNode,
      ],
    });
  });
  const others = sheet().nodes.filter(node => ![op, dot, hex].includes(node.id));
  expect(others).toHaveLength(17);
  for (const node of others) {
    // The two that can be bypassed, with the op selected beside them
    const count = node.kind === 'op' || node.kind === 'chain' ? 2 : 1;
    expectBlockOnEvery([node], op, [
      'Collapse selection into a chain',
      'Save selection as a chain in the library…',
      `Bypass the ${count} selected`,
      'Select connected nodes, Nothing to add (greyed)',
      'Frame',
      'Copy',
      'Cut',
      'Duplicate',
      'Delete the selected nodes',
    ]);
  }
});

it('what can’t be done to the selection is greyed, and says why', () => {
  let view = '';
  act(() => void (view = add({ kind: 'monitor.hex' }, 700)));
  expectBlockOnEvery([{ id: view, kind: 'monitor.hex' }], dot, [
    'Collapse selection into a chain, Can’t be a chain (greyed)',
    'Save selection as a chain in the library…, Can’t be a chain (greyed)',
    'Bypass, No eligible nodes (greyed)',
    'Select connected nodes, Nothing to add (greyed)',
    'Frame',
    'Copy',
    'Cut',
    'Duplicate',
    'Delete the selected nodes',
  ]);
});

it('what follows a monitor selected alone hears of a box once, at its release', () => {
  const heard = jest.fn();
  const stop = onNodeSelect(heard);
  const canvas = document.querySelector('[data-node-canvas-container]') as HTMLElement;
  press(canvas, { x: 2, y: 300 }, { shiftKey: true });
  moveMouse(60, 120);
  moveMouse(205, 120);
  moveMouse(60, 120);
  expect(heard).not.toHaveBeenCalled();
  release();
  expect(heard.mock.calls).toEqual([[[op]]]);
  stop();
});

const at = (x: number) => ({ x, y: 100 });

function passing(): ChainDoc {
  return {
    id: 'encode.demo.pass',
    defVersion: 1,
    hash: '',
    history: [],
    card: { name: 'Pass' },
    inputs: [{ port: 'i1', node: 'c1' }],
    outputs: [{ port: 'o1', node: 'c2' }],
    params: [],
    sheet: {
      nodes: [
        { id: 'c1', type: 'chainInput', port: 'i1', name: 'In', order: 0, valueType: 'bytes' },
        { id: 'c2', type: 'chainOutput', port: 'o1', name: 'Out', order: 0, valueType: 'bytes' },
      ].map((node, i) => ({ ...node, ...at(i * 300) })),
      edges: [{ from: { node: 'c1', port: 'out' }, to: { node: 'c2', port: 'in' } }],
    },
    pair: null,
    sources: [],
    view: { zoom: 1, pan: { x: 0, y: 0 } },
  } as unknown as ChainDoc;
}

/** Shows the definition, opened from an instance on the sheet */
const openChain = (definition: ChainDoc) =>
  act(() => {
    const chain = { ...definition, hash: hashChain(definition) };
    useChainsStore.getState().setVersions({ versions: [chain], bases: {} });
    const raw = { id: 'n9', type: 'chain', chain: chain.id, hash: chain.hash, params: {} };
    const instance = { id: 'n9', kind: 'chain', definition: chain, params: {}, raw, ...at(0) };
    useSheetStore.setState({ nodes: [instance as unknown as BmUiNode], edges: [] });
    expect(openInstance('n9')).toBe(true);
  });

it.each([
  ['an own', `ch-${'1'.repeat(32)}`, true],
  ['a built-in', passing().id, false],
])('Escape in a drag or a box leaves %s chain open', async (_name, id, moves) => {
  openChain({ ...passing(), id });
  const drawn = nodeElement('c1').style.transform;
  click(gripOf('c1'));
  press(gripOf('c1'));
  moveMouse(30, 0);
  expect(nodeElement('c1').style.transform !== drawn).toBe(moves);
  pressKey('Escape');
  release();
  expect(nodeElement('c1').style.transform).toBe(drawn);
  expect(sheet().nodes.map(node => node.x)).toEqual([0, 300]);
  expect(sheet().selected).toEqual(['c1']);

  act(() => useBmSettings.getState().setSheetSetting('dragLock', false));
  const canvas = document.querySelector('[data-node-canvas-container]') as HTMLElement;
  press(canvas, { x: 390, y: 300 });
  moveMouse(320, 120);
  expect(sheet().selected).toEqual(['c2']);
  pressKey('Escape');
  release();
  expect(sheet().selected).toEqual(['c1']);
  expect(useOpenChain.getState().levels).toHaveLength(1);
  act(() => {
    useBmSettings.getState().setSheetSetting('dragLock', true);
    goTo(0);
  });
  // A refusal in the same task as this one's would flash no more
  await act(() => new Promise(done => setTimeout(done, 0)));
});

it('in a built-in chain’s definition a drag is refused with one flash, and a click selects', async () => {
  openChain(passing());
  const flashes = () => useOpenChain.getState().flash;
  const before = flashes();
  const drawn = nodeElement('c1').style.transform;
  click(gripOf('c1'));
  click(gripOf('c2'), { shiftKey: true });
  expect(flashes()).toBe(before);
  press(gripOf('c1'));
  moveMouse(4, 0);
  expect(flashes()).toBe(before);
  for (const x of [5, 50, 90]) {
    moveMouse(x, 0);
    // One flash a task, however many refusals: the next move is in another
    await act(() => new Promise(done => setTimeout(done, 0)));
  }
  expect(flashes()).toBe(before + 1);
  expect(nodeElement('c1').style.transform).toBe(drawn);
  release();
  expect(flashes()).toBe(before + 1);
  expect(sheet().nodes.map(node => node.x)).toEqual([0, 300]);
  expect(sheet().selected).toEqual(['c1', 'c2']);
  click(gripOf('c1'));
  expect(sheet().selected).toEqual(['c1']);
  act(() => goTo(0));
});

it('a drag ends with its sheet: the nodes of the next one with the same ids stay', () => {
  click(gripOf(op));
  click(gripOf(dot), { shiftKey: true });
  press(gripOf(op));
  moveMouse(30, 0);
  const other = [
    { ...sheet().nodes[0], x: 5, y: 5 },
    { ...sheet().nodes[1], x: 90, y: 5 },
  ];
  act(() => {
    useSheetsStore.getState().select('b');
    useSheetStore.setState({ nodes: other });
  });
  moveMouse(60, 0);
  release();
  expect(sheet().nodes.map(node => [node.x, node.y])).toEqual([
    [5, 5],
    [90, 5],
  ]);
});
