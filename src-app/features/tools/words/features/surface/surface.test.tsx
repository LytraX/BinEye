import '@i18n';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system';
import { openDocument } from '@/words/stores';
import { useDocumentStore } from '@/words/stores/document-store';
import { applyHistory, flushHistory } from '@/words/stores/history';
import { createCalculatorSheet, createNumberSheet } from '@shared/tools/words/edit/sheets';
import { parseFixture } from '@/words/stores/format-test-utils';
import { Surface } from './surface';

jest.mock('@/words/features/sheets', () => ({
  BitsSheet: () => null,
  CalculatorSheet: () => null,
}));
jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
});

const gestures = {
  'close button': (tab: HTMLElement) =>
    fireEvent.click(within(tab).getByRole('button', { name: 'Close sheet' })),
  Delete: (tab: HTMLElement) => fireEvent.keyDown(tab, { key: 'Delete' }),
  'middle click': (tab: HTMLElement) => {
    fireEvent.mouseDown(tab, { button: 1 });
    fireEvent.mouseUp(tab, { button: 1 });
  },
};

function sheetsDocument(linkCount = 0) {
  const document = parseFixture('feature-calculator/document.words.bineye');
  document.sheets = [
    { ...createNumberSheet('value', 'Number with a value'), int: 1n },
    ...document.sheets.filter(sheet => sheet.type === 'calculator'),
    createNumberSheet('zero', 'Empty number'),
    createCalculatorSheet('canvas', 'Empty calculator'),
    ...Array.from({ length: linkCount }, (_, index) => ({
      ...createCalculatorSheet(`linked-${index}`, `Linked calculator ${index + 1}`),
      nodes: [{ id: 'link', type: 'number' as const, x: 0, y: 0, refId: 'zero' }],
    })),
  ];
  return document;
}

function openSheets(linkCount = 0) {
  openDocument(sheetsDocument(linkCount));
  render(
    <>
      <Surface />
      <DialogSystem />
    </>
  );
}

it.each([
  ['close button', 'Number with a value'],
  ['Delete', 'Calculator A'],
  ['middle click', 'Number with a value'],
] as const)('asks before closing a sheet with content by %s', (gesture, name) => {
  openSheets();
  const tab = () => screen.getByRole('tab', { name });
  const ids = () => useDocumentStore.getState().sheetOrder;
  const before = ids();
  fireEvent.click(tab());
  gestures[gesture](tab());
  expect(screen.getByRole('dialog', { name: 'Close the sheet' })).toHaveTextContent(
    `Close ${name}? Its contents go with it.`
  );
  expect(ids()).toEqual(before);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(ids()).toEqual(before);
  gestures[gesture](tab());
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
  expect(ids()).toHaveLength(before.length - 1);
  expect(screen.queryByRole('tab', { name })).toBeNull();
});

it('asks before closing a calculator that has only a frame', () => {
  openSheets();
  const place = { x: 0, y: 0, width: 300, height: 200 };
  useDocumentStore.getState().changeFrames('canvas', () => [{ id: 'f1', colour: 'c1', ...place }]);
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Empty calculator' }), { key: 'Delete' });
  expect(screen.getByRole('dialog', { name: 'Close the sheet' })).toHaveTextContent(
    'Close Empty calculator? Its contents go with it.'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
});

it.each(['Empty number', 'Empty calculator'])(
  'asks before closing %s with what a later build wrote in it',
  name => {
    openSheets();
    const { sheets } = useDocumentStore.getState();
    useDocumentStore.setState({
      sheets: Object.fromEntries(
        Object.entries(sheets).map(([id, sheet]) => [id, { ...sheet, extra: { frames: [1] } }])
      ),
    });
    fireEvent.keyDown(screen.getByRole('tab', { name }), { key: 'Delete' });
    expect(screen.getByRole('dialog', { name: 'Close the sheet' })).toHaveTextContent(
      `Close ${name}? Its contents go with it.`
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  }
);

it.each(['Empty number', 'Empty calculator'])('closes %s immediately', name => {
  openSheets();
  fireEvent.keyDown(screen.getByRole('tab', { name }), { key: 'Delete' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('tab', { name })).toBeNull();
});

it.each([
  ['Delete', 1, 'This will break 1 Number Link.'],
  ['middle click', 2, 'This will break 2 Number Links.'],
] as const)('warns about links to a default zero sheet on %s', (gesture, count, warning) => {
  openSheets(count);
  const tab = screen.getByRole('tab', { name: 'Empty number' });
  fireEvent.click(tab);
  const sheetsBefore = useDocumentStore.getState().sheets;
  expect(sheetsBefore.zero).toMatchObject({ int: 0n });

  gestures[gesture](tab);
  const dialog = screen.getByRole('dialog', { name: 'Close the sheet' });
  expect(dialog).toHaveTextContent(`Close Empty number? ${warning}`);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(useDocumentStore.getState().sheets).toBe(sheetsBefore);

  gestures[gesture](tab);
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('tab', { name: 'Empty number' })).toBeNull();
  for (let index = 0; index < count; index++) {
    expect(useDocumentStore.getState().sheets[`linked-${index}`]).toBe(
      sheetsBefore[`linked-${index}`]
    );
  }
});

it('moves a sheet by its tab’s keys, and an undo puts it back', () => {
  openSheets();
  const order = () => useDocumentStore.getState().sheetOrder;
  const first = order();
  const shown = screen.getByRole('tab', { selected: true }).textContent;
  const last = screen.getByRole('tab', { name: 'Empty calculator' });
  act(() => last.focus());
  fireEvent.keyDown(last, { key: 'ArrowLeft', ctrlKey: true, shiftKey: true });
  expect(order()).toEqual([...first.slice(0, -2), 'canvas', 'zero']);
  expect(screen.getByRole('tab', { selected: true })).toHaveTextContent(shown ?? '');
  expect(last).toHaveFocus();
  act(() => {
    flushHistory();
    applyHistory('undo');
  });
  expect(order()).toEqual(first);
});

it('ends a sheet’s drag when another document is opened, with sheets of the same ids', () => {
  openSheets();
  const at = { button: 0, buttons: 1, clientY: 5 };
  const [first] = screen.getAllByRole('tab');
  fireEvent.mouseDown(first, { ...at, clientX: 5 });
  fireEvent.mouseMove(first, { ...at, clientX: 60 });
  const ghost = () => document.querySelector('[data-tab-ghost]');
  expect(ghost()).not.toBeNull();
  act(() => openDocument(sheetsDocument()));
  expect(ghost()).toBeNull();
});
