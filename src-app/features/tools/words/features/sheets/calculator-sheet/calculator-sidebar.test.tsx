/**
 * The calculator's sidebar adds nodes: one clicked in a free spot, one dropped where it was let go,
 * and a Number Link only once its number sheet is chosen.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useViewStateStore } from '@/words/stores/view-state-store';
import { CalculatorSidebar } from './calculator-sidebar';

// The app's texts loaded, for the titles
void i18n;

const canvas = document.createElement('div');

jest.mock('@features/node-canvas/engine/engine-context', () => ({
  useNodeCanvasEngine: () => ({
    getContainer: () => canvas,
    getContainerRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    getNodeRect: () => null,
    screenToWorld: (x: number, y: number) => ({ x: x - 100, y: y - 50 }),
  }),
}));

let sheets = [{ id: 'sheet-a', displayName: 'Number A' }];
jest.mock('@/words/stores/sheet-hooks', () => ({
  ...jest.requireActual('@/words/stores/sheet-hooks'),
  useNumberSheetList: () => sheets,
}));
jest.mock('@/words/ui/sheet-selection-chip', () => ({
  SheetSelectionChip: ({
    sheet,
    onClick,
  }: {
    sheet: { displayName: string };
    onClick: () => void;
  }) => <button onClick={onClick}>{sheet.displayName}</button>,
}));

// What jsdom lacks and the panel's scrollbar uses
beforeAll(() => {
  const nothing = () => undefined;
  window.matchMedia ??= ((media: string) => ({
    matches: false,
    media,
    addEventListener: nothing,
    removeEventListener: nothing,
  })) as unknown as typeof window.matchMedia;
  window.ResizeObserver ??= class {
    observe = nothing;
    unobserve = nothing;
    disconnect = nothing;
  } as unknown as typeof ResizeObserver;
  document.elementFromPoint = () => canvas;
});

const addNode = jest.fn();
beforeEach(() => {
  sheets = [{ id: 'sheet-a', displayName: 'Number A' }];
  addNode.mockClear();
  useCalculatorStore.setState({ addNode });
  render(<CalculatorSidebar />);
});

const row = (key: string) => document.querySelector(`[data-picker-entry="${key}"]`) as HTMLElement;
const click = (key: string) => {
  fireEvent.mouseDown(row(key), { button: 0, buttons: 1 });
  fireEvent.mouseUp(window);
};
const drop = (key: string, clientX: number, clientY: number) => {
  fireEvent.mouseDown(row(key), { button: 0, buttons: 1, clientX: 0, clientY: 0 });
  fireEvent.mouseMove(window, { buttons: 1, clientX, clientY });
  fireEvent.mouseUp(window, { clientX, clientY });
};
const choice = () => screen.queryByText('Number A');

it('adds the one clicked in a free spot, and the one dropped where it was let go', () => {
  click('operation.add');
  expect(addNode).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: 'add', x: 30, y: 30 })
  );
  drop('operation.mux', 400, 250);
  expect(addNode).toHaveBeenLastCalledWith(
    expect.objectContaining({ operation: 'mux', x: 300, y: 200 })
  );
});

it('adds a Number Link once its sheet is chosen: in a free spot, or where it was dropped', () => {
  click('number.link');
  expect(addNode).not.toHaveBeenCalled();
  fireEvent.click(choice() as HTMLElement);
  expect(addNode).toHaveBeenLastCalledWith(
    expect.objectContaining({ refId: 'sheet-a', x: 30, y: 30 })
  );
  drop('number.link', 400, 250);
  fireEvent.click(choice() as HTMLElement);
  expect(addNode).toHaveBeenLastCalledWith(
    expect.objectContaining({ refId: 'sheet-a', x: 300, y: 200 })
  );
  expect(addNode).toHaveBeenCalledTimes(2);
});

it('asks anew for a link dragged while the choice is open, whatever the click ending the drag', () => {
  jest.useFakeTimers();
  click('number.link');
  act(() => void jest.runAllTimers());
  drop('number.link', 400, 250);
  fireEvent.click(document.body);
  expect(choice()).not.toBeNull();
  jest.useRealTimers();
  fireEvent.click(choice() as HTMLElement);
  expect(addNode).toHaveBeenCalledWith(expect.objectContaining({ x: 300, y: 200 }));
});

it('closes the choice when another sheet is shown, and adds nothing', () => {
  click('number.link');
  expect(choice()).not.toBeNull();
  act(() => useViewStateStore.setState({ activeSheetId: 'another' }));
  expect(choice()).toBeNull();
  expect(addNode).not.toHaveBeenCalled();
});
