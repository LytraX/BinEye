/** The row both tools share: its buttons, its two menus, and what it says of the document */
import '@i18n';
import type { ComponentProps } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { LuUndo2 } from 'react-icons/lu';
import { FileToolbar } from './file-toolbar';

type Props = ComponentProps<typeof FileToolbar>;
const run = {
  new: jest.fn(),
  kind: jest.fn(),
  open: jest.fn(),
  save: jest.fn(),
  saveAs: jest.fn(),
  close: jest.fn(),
};
const step = { label: 'Undo', hint: 'Undo', icon: <LuUndo2 />, onClick: () => undefined };
const props: Props = {
  newFile: { onClick: run.new },
  open: { onClick: run.open },
  save: { onClick: run.save },
  saveAs: { onClick: run.saveAs, data: { 'data-x': 'saveAs' } },
  undo: step,
  redo: { ...step, label: 'Redo', hint: 'Redo' },
  close: { onClick: run.close },
  name: 'a.bineye',
  dirty: false,
  nameHint: 'C:\\a.bineye',
};
const button = (name: string) => screen.getByRole('button', { name });
const SAVE_MENU = 'More ways to save';
/** A press as the keyboard makes it: the key, then the click the browser adds */
const byKey = (element: HTMLElement) => {
  act(() => element.focus());
  fireEvent.keyDown(element, { key: 'Enter' });
  fireEvent.click(element);
};

beforeEach(() => Object.values(run).forEach(fn => fn.mockClear()));

it('each button does its own', () => {
  render(<FileToolbar {...props} />);
  for (const name of ['New', 'Open', 'Save', 'Close']) fireEvent.click(button(name));
  expect([run.new, run.open, run.save, run.close].map(fn => fn.mock.calls.length)).toEqual([
    1, 1, 1, 1,
  ]);
  expect(run.saveAs).not.toHaveBeenCalled();
});

it('New has an arrow only for a tool with several kinds', () => {
  const { rerender } = render(<FileToolbar {...props} />);
  expect(screen.queryByRole('button', { name: 'New document of a kind' })).toBeNull();
  const kinds = ['Numbers', 'Calculator'].map(label => ({
    key: label,
    label,
    onClick: () => run.kind(label),
  }));
  rerender(<FileToolbar {...props} newFile={{ onClick: run.new, kinds }} />);
  fireEvent.click(button('New document of a kind'));
  expect(screen.getAllByRole('menuitem').map(e => e.textContent)).toEqual([
    'Numbers',
    'Calculator',
  ]);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Calculator' }));
  expect(run.kind.mock.calls).toEqual([['Calculator']]);
  expect(run.new).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('Save As is in Save’s menu, also when Save has nothing to do', () => {
  render(<FileToolbar {...props} save={{ onClick: run.save, disabled: true }} />);
  expect(button('Save')).toBeDisabled();
  const arrow = button(SAVE_MENU);
  expect(arrow).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(arrow);
  expect(arrow).toHaveAttribute('aria-expanded', 'true');
  const item = screen.getByRole('menuitem', { name: 'Save As' });
  expect(item).toHaveAttribute('data-x', 'saveAs');
  fireEvent.click(item);
  expect(run.saveAs).toHaveBeenCalledTimes(1);
});

it('an arrow with nothing to offer is off, and its open menu goes', () => {
  const { rerender } = render(<FileToolbar {...props} />);
  fireEvent.click(button(SAVE_MENU));
  expect(screen.getByRole('menu')).toBeInTheDocument();
  rerender(<FileToolbar {...props} saveAs={{ onClick: run.saveAs, disabled: true }} />);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(button(SAVE_MENU)).toBeDisabled();
  expect(button('Save')).toBeEnabled();
});

it('by the keyboard: the first item has the focus, Escape gives it back to the arrow', async () => {
  render(<FileToolbar {...props} />);
  byKey(button(SAVE_MENU));
  const item = screen.getByRole('menuitem', { name: 'Save As' });
  expect(item).toHaveFocus();
  fireEvent.keyDown(item, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
  expect(button(SAVE_MENU)).toHaveFocus();
  byKey(button(SAVE_MENU));
  fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Save As' }), { key: 'Enter' });
  expect(run.saveAs).toHaveBeenCalledTimes(1);
});

it('says that there are unsaved changes, and keeps the name as it is', () => {
  const { rerender, container } = render(<FileToolbar {...props} nameData={{ 'data-n': '' }} />);
  const name = () => container.querySelector('[data-n]');
  expect(screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
  expect(name()).toHaveTextContent(/^a\.bineye$/);
  rerender(<FileToolbar {...props} nameData={{ 'data-n': '' }} dirty />);
  expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeInTheDocument();
  expect(name()).toHaveTextContent(/^a\.bineye$/);
});

it('Close has its own state', () => {
  render(<FileToolbar {...props} close={{ onClick: run.close, disabled: true }} />);
  expect(button('Close')).toBeDisabled();
  expect(within(button('Close')).queryByText('Close')).toBeNull();
});
