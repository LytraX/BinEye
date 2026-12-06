import '@i18n';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system';
import { openDocument } from '@/words/stores';
import { useDocumentStore } from '@/words/stores/document-store';
import { createCalculatorSheet, createNumberSheet } from '@/words/stores/document/sheets';
import { parseFixture } from '@/words/stores/format-test-utils';
import { Surface } from './surface';

jest.mock('@/words/features/sheets', () => ({
  BitsSheet: () => null,
  CalculatorSheet: () => null,
}));
jest.mock('@/words/features/main-toolbar', () => ({ MainToolbar: () => null }));
jest.mock('@/words/features/welcome', () => ({ Welcome: () => null }));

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
  'middle click': (tab: HTMLElement) => fireEvent.mouseUp(tab, { button: 1 }),
};

function openSheets() {
  const document = parseFixture('feature-calculator/document.words.bineye');
  document.sheets = [
    { ...createNumberSheet('value', 'Number with a value'), int: 1n },
    ...document.sheets.filter(sheet => sheet.type === 'calculator'),
    createNumberSheet('zero', 'Empty number'),
    createCalculatorSheet('canvas', 'Empty calculator'),
  ];
  openDocument(document);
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
    `Close ${name}? Its contents will be lost.`
  );
  expect(ids()).toEqual(before);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(ids()).toEqual(before);
  gestures[gesture](tab());
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
  expect(ids()).toHaveLength(before.length - 1);
  expect(screen.queryByRole('tab', { name })).toBeNull();
});

it.each(['Empty number', 'Empty calculator'])('closes %s immediately', name => {
  openSheets();
  fireEvent.keyDown(screen.getByRole('tab', { name }), { key: 'Delete' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('tab', { name })).toBeNull();
});
