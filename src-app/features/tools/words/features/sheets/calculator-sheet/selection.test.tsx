/** The calculator's selection and its keys, on the tool's own page */
import '@i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { CalculatorSheetV2 } from '@shared/format/words';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';
import {
  applyHistory,
  flushHistory,
  openDocument,
  setActiveSheet,
  useCalculatorStore,
  useDocumentStore,
} from '@/words/stores';
import { EditPopper } from '@ui/edit-popper';
import { Surface } from '@/words/features/surface/surface';

jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
// It measures the page with Vite's `import.meta`
jest.mock('@/words/features/calculator/export/export-sheet', () => ({
  saveCalculatorSheetExport: jest.fn(),
}));
jest.mock('@features/node-canvas/export/rasterize', () => ({ reducedPngScale: () => null }));

const at = (x: number, y: number) => ({ x, y });
const store = () => useCalculatorStore.getState();
const ids = () =>
  (useDocumentStore.getState().sheets.calc as CalculatorSheetV2).nodes.map(node => node.id);
const node = (id: string) => document.getElementById(`calc-node-${id}`) as HTMLElement;
const outlined = () => ['n', 'add', 'dot'].filter(id => node(id)?.style.outline);
const key = (name: string, options = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...options });

function click(element: HTMLElement, options = {}) {
  fireEvent.pointerDown(element, options);
  fireEvent.mouseDown(element, options);
  fireEvent.pointerUp(element, options);
  fireEvent.mouseUp(element, options);
}

beforeAll(() => {
  // jsdom has none, and its plain event carries no button nor key
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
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

beforeEach(async () => {
  openDocument({
    tool: 'words',
    version: 2,
    sheets: [
      {
        ...createCalculatorSheet('calc', 'Calculator A'),
        nodes: [
          {
            id: 'n',
            type: 'number',
            refId: null,
            int: 5n,
            intResolution: 8,
            signMap: {},
            ...at(0, 0),
          },
          { id: 'add', type: 'operation', operation: 'add', inputCount: 2, ...at(300, 0) },
          { id: 'dot', type: 'reroute', angleIn: 180, angleOut: 0, ...at(700, 0) },
        ],
      },
      createNumberSheet('bits', 'Number A'),
    ],
  } as never);
  act(() => setActiveSheet('calc'));
  render(
    <MemoryRouter>
      <main>
        <Surface />
        <EditPopper />
      </main>
    </MemoryRouter>
  );
  await waitFor(() => expect(node('n')).toBeInTheDocument());
});

it('a click outlines the node and Shift adds one, a dot as any other', () => {
  click(node('n'));
  expect(outlined()).toEqual(['n']);
  click(node('dot'), { shiftKey: true });
  expect(outlined()).toEqual(['n', 'dot']);
  expect(node('dot').style.borderRadius).toBe('50%');
  key('Escape');
  expect(outlined()).toEqual([]);
});

it('Delete takes the selected nodes in one step, and undo brings them back selected', () => {
  click(node('n'));
  click(node('add'), { ctrlKey: true });
  key('Delete');
  expect(ids()).toEqual(['dot']);
  act(() => flushHistory());
  act(() => void applyHistory('undo'));
  expect(ids()).toEqual(['n', 'add', 'dot']);
  expect(outlined()).toEqual(['n', 'add']);
});

it('Alt+R turns the selected dot, F2 opens the name of the one node selected', async () => {
  click(node('dot'));
  key('r', { altKey: true, code: 'KeyR' });
  const { nodes } = useDocumentStore.getState().sheets.calc as CalculatorSheetV2;
  expect(nodes[2]).toMatchObject({ angleIn: 270, angleOut: 90 });
  key('F2');
  expect(document.querySelector('input[placeholder="Number"]')).toBeNull();
  click(node('n'));
  key('F2');
  expect(await screen.findByPlaceholderText('Number')).toBeInTheDocument();
  key('Delete');
  act(() => store().select('add', true));
  key('Delete');
  expect(ids()).toEqual(['n', 'add', 'dot']);
});

it('typing in the selected Number keeps it, and so does the Delete after Enter', () => {
  click(node('n'));
  fireEvent.click(within(node('n')).getByText('5'));
  const field = node('n').querySelector('textarea') as HTMLTextAreaElement;
  act(() => field.focus());
  expect(key('Delete')).toBe(true);
  key('Enter');
  expect(node('n').querySelector('textarea')).toBeNull();
  key('Delete');
  expect(ids()).toHaveLength(3);
  click(node('n'));
  key('Delete');
  expect(ids()).toEqual(['add', 'dot']);
});

it('a bit pressed selects its node, over another whose menu was open, and Delete takes none', () => {
  const more = node('add').querySelector('[data-header-action="more"]') as HTMLElement;
  click(more);
  act(() => more.focus());
  expect(outlined()).toEqual(['add']);
  const bits = within(node('n')).getByRole('application');
  Object.defineProperty(bits, 'clientWidth', { value: 100 });
  bits.getBoundingClientRect = () => new DOMRect(0, 0, 100, 10);
  // The strip cancels the pointer's event: no mouse event follows
  expect(fireEvent.pointerDown(bits)).toBe(false);
  fireEvent.pointerUp(bits);
  expect(outlined()).toEqual(['n']);
  expect(more).toHaveFocus();
  key('Delete');
  expect(ids()).toHaveLength(3);
  click(node('n').querySelector('[data-node-header]') as HTMLElement);
  key('Delete');
  expect(ids()).toEqual(['add', 'dot']);
});

it('does nothing on a bits sheet, nor on the calculator’s tab but closing it', () => {
  click(node('n'));
  const tab = screen.getByRole('tab', { name: 'Calculator A' });
  act(() => tab.focus());
  key('Backspace');
  expect(ids()).toHaveLength(3);
  act(() => tab.blur());
  click(node('n'));
  act(() => setActiveSheet('bits'));
  key('Delete');
  expect(ids()).toHaveLength(3);
});

it('its menus show the keys', () => {
  fireEvent.click(node('n').querySelector('[data-header-action="more"]') as HTMLElement);
  expect(screen.getByRole('menuitem', { name: /Rename/ })).toHaveTextContent('F2');
  expect(screen.getByRole('menuitem', { name: /Remove/ })).toHaveTextContent('DELETE');
});

it('a Reroute’s menu shows the key', () => {
  fireEvent.contextMenu(node('dot').querySelector('[data-junction]') as HTMLElement);
  expect(screen.getByRole('menuitem', { name: /Delete reroute/ })).toHaveTextContent('DELETE');
});
