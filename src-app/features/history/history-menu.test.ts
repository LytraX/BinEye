/** The desktop's Edit menu with two tools: the one in front has it, and one's other window its own */
import { create } from 'zustand';
import { addOwnerWindow, type OwnerWindow } from '@ui/owner-window';
import { keepHistoryMenu, type MenuHistory } from './history-menu';

const host = globalThis as { __bmHistoryMenu?: jest.Mock };
const tool = (steps: { undo?: object; redo?: object }) => ({
  useStore: create<{ undo: unknown; redo: unknown }>()(() => ({
    undo: steps.undo,
    redo: steps.redo,
  })),
  run: jest.fn(),
  textField: (target: EventTarget | null) => target instanceof HTMLInputElement,
});
const choose = (direction: string) =>
  window.dispatchEvent(new CustomEvent('bineye-history', { detail: direction }));

const off: (() => void)[] = [];
const keep = (history: MenuHistory, place: 'page' | 'window') => {
  const stop = keepHistoryMenu(history, place);
  off.push(stop);
  return stop;
};

beforeEach(() => {
  host.__bmHistoryMenu = jest.fn(() => Promise.resolve());
});
afterEach(() => {
  off.splice(0).forEach(stop => stop());
  delete host.__bmHistoryMenu;
});
/** The menu's last state: a field's own undo, whether there is an undo, a redo */
const menu = () => host.__bmHistoryMenu?.mock.lastCall as unknown[];

it('is the shown tool’s, as each is shown in turn', () => {
  const one = tool({ undo: {} });
  const two = tool({ redo: {} });
  const hideOne = keep(one, 'page');
  expect(menu()).toEqual([false, true, false]);
  hideOne();
  keep(two, 'page');
  expect(menu()).toEqual([false, false, true]);
  choose('redo');
  expect(two.run).toHaveBeenCalledWith('redo');
  expect(one.run).not.toHaveBeenCalled();
  two.useStore.setState({ undo: {} });
  expect(menu()).toEqual([false, true, true]);
});

it('is the page’s tool’s in the page, and the other tool’s in its window', () => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as OwnerWindow;
  let focused = false;
  win.document.hasFocus = () => focused;
  off.push(addOwnerWindow(win), () => frame.remove());
  const windowed = tool({ redo: {} });
  const page = tool({ undo: {} });
  keep(windowed, 'window');
  keep(page, 'page');
  expect(menu()).toEqual([false, true, false]);
  choose('undo');
  expect(page.run).toHaveBeenCalledTimes(1);

  focused = true;
  win.dispatchEvent(new win.Event('focus'));
  expect(menu()).toEqual([false, false, true]);
  choose('redo');
  expect(windowed.run).toHaveBeenCalledTimes(1);
  expect(page.run).toHaveBeenCalledTimes(1);
});

it('is the field’s own while a text is typed in it, with the focus where it was', async () => {
  const field = document.createElement('input');
  document.body.append(field);
  off.push(() => field.remove());
  const typing = (on: boolean) => field.toggleAttribute('data-typing', on);
  const page = {
    ...tool({ undo: {} }),
    textField: (target: EventTarget | null) => target === field && field.matches('[data-typing]'),
  };
  keep(page, 'page');
  field.focus();
  expect(menu()).toEqual([false, true, false]);

  field.dispatchEvent(new Event('input', { bubbles: true }));
  typing(true);
  await Promise.resolve();
  expect(menu()).toEqual([true, true, false]);

  // More typing says nothing new
  const told = host.__bmHistoryMenu?.mock.calls.length;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await Promise.resolve();
  expect(host.__bmHistoryMenu).toHaveBeenCalledTimes(told as number);

  typing(false);
  field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }));
  await Promise.resolve();
  expect(menu()).toEqual([false, true, false]);
});
