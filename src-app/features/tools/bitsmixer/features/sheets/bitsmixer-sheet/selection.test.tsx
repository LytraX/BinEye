/** The sheet's selection keys, on BitsMixer's own sheet: Delete, and those it had */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { NodeCanvasEngineProvider } from '@features/node-canvas/engine/engine-context';
import type { NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { BitsMixerSheet } from './bitsmixer-sheet';

jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
// It measures the page with Vite's `import.meta`
jest.mock('./export-sheet', () => ({ saveShownSheet: jest.fn() }));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

const sheet = useSheetStore.getState;
const add = (node: NewNode) => sheet().addNode(node, { x: 0, y: 0 });
const ids = () => sheet().nodes.map(node => node.id);
const node = (id: string) => document.getElementById(`calc-node-${id}`) as HTMLElement;
const key = (name: string, options = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...options });

function click(element: HTMLElement, options = {}) {
  fireEvent.pointerDown(element, options);
  fireEvent.mouseDown(element, options);
  fireEvent.pointerUp(element, options);
  fireEvent.mouseUp(element, options);
}

let hex: string;
let op: string;
let dot: string;

beforeAll(() => {
  registerOpTexts();
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  // jsdom lays nothing out: what isn't hidden is on the screen (a closed select's list is hidden)
  jest.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const hidden = this.closest('[style*="display: none"]');
    return (hidden ? [] : [{}]) as unknown as DOMRectList;
  });
});
afterAll(() => jest.restoreAllMocks());

beforeEach(() => {
  useSourceStore.getState().reset();
  const viewport = { x: 0, y: 0, zoom: 1 };
  useSheetsStore
    .getState()
    .loadAll(
      [{ id: 'a', displayName: 'First', nodes: [], edges: [], viewport, hideSpeedNotes: false }],
      'a'
    );
  hex = add({ kind: 'input', mode: 'hex' });
  op = add({ kind: 'op', op: 'encode.base64.encode' });
  dot = add({ kind: 'reroute' });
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

it('Delete takes the selected nodes and their sources in one step', () => {
  click(node(hex));
  click(node(dot), { shiftKey: true });
  key('Delete');
  expect(ids()).toEqual([op]);
  expect(useSourceStore.getState().sources).toEqual({});
  act(() => flushHistory());
  act(() => void applyHistory('undo'));
  expect(ids()).toEqual([hex, op, dot]);
  expect(sheet().selected).toEqual([hex, dot]);
});

it('Delete and Backspace in an Input’s bytes are the hex editor’s', () => {
  click(node(hex));
  const field = node(hex).querySelector('textarea') as HTMLTextAreaElement;
  act(() => field.focus());
  key('Delete');
  key('Backspace');
  expect(ids()).toHaveLength(3);
});

it('Alt+R, Alt+B and Escape do what they did', () => {
  click(node(dot));
  key('r', { altKey: true, code: 'KeyR' });
  expect(sheet().nodes[2]).toMatchObject({ angleIn: 270, angleOut: 90 });
  click(node(op));
  key('b', { altKey: true, code: 'KeyB' });
  expect(sheet().nodes[1]).toMatchObject({ bypass: true });
  key('Escape');
  expect(sheet().selected).toEqual([]);
});

it('a Reroute’s menu shows the key', () => {
  fireEvent.contextMenu(node(dot).querySelector('[data-junction]') as HTMLElement);
  expect(screen.getByRole('menuitem', { name: /Delete reroute/ })).toHaveTextContent('DELETE');
});
