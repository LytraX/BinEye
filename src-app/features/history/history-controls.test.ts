/** Two tools that each draw into a window of their own: whose undo the keys are there, and when */
import { create } from 'zustand';
import { addOwnerWindow, type OwnerWindow } from '@ui/owner-window';
import { createHistoryControls } from './history-controls';

/** A tool with a history, and its window */
function openTool() {
  const run = jest.fn();
  const release = jest.fn();
  const hold = jest.fn(() => release);
  const { installWindow } = createHistoryControls({
    history: {
      useStore: create<{ undo: unknown; redo: unknown }>()(() => ({ undo: {}, redo: {} })),
      startTyping: () => undefined,
      finishTyping: () => undefined,
      typingTarget: () => undefined,
      flush: () => undefined,
    },
    run,
    gestures: { hold, changes: () => 0 },
  });
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as OwnerWindow;
  const stop = installWindow(win);
  const unlist = addOwnerWindow(win);
  const pointer = (type: string) =>
    win.document.body.dispatchEvent(
      Object.assign(new win.Event(type, { bubbles: true }), { pointerId: 1 })
    );
  const field = () => win.document.body.appendChild(win.document.createElement('textarea'));
  const undo = (target: HTMLElement = win.document.body) =>
    target.dispatchEvent(
      new win.KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true })
    );
  const close = () => {
    stop();
    unlist();
    frame.remove();
  };
  return { run, hold, release, stop, pointer, field, undo, close };
}

let one: ReturnType<typeof openTool>;
let two: ReturnType<typeof openTool>;
beforeEach(() => {
  jest.useFakeTimers();
  one = openTool();
  two = openTool();
});
afterEach(() => {
  one.close();
  two.close();
  jest.useRealTimers();
});

it('undoes the window’s own tool, not the other one', () => {
  one.undo();
  expect(one.run.mock.calls).toEqual([['undo']]);
  expect(two.run).not.toHaveBeenCalled();
  two.undo();
  expect(two.run.mock.calls).toEqual([['undo']]);
  expect(one.run).toHaveBeenCalledTimes(1);

  one.stop();
  one.undo();
  two.undo();
  expect(one.run).toHaveBeenCalledTimes(1);
  expect(two.run).toHaveBeenCalledTimes(2);
});

it('undoes from a text that is only shown, not from one typed in', () => {
  const area = one.field();
  one.undo(area);
  expect(one.run).not.toHaveBeenCalled();
  area.readOnly = true;
  one.undo(area);
  expect(one.run.mock.calls).toEqual([['undo']]);
});

it('makes a press one step of the window’s own tool, and undoes nothing under it', () => {
  one.pointer('pointerdown');
  expect([one.hold, two.hold].map(hold => hold.mock.calls.length)).toEqual([1, 0]);
  one.undo();
  two.undo();
  expect(one.run).not.toHaveBeenCalled();
  expect(two.run).toHaveBeenCalledTimes(1);

  one.pointer('pointerup');
  jest.runOnlyPendingTimers();
  expect(one.release).toHaveBeenCalledTimes(1);
  one.undo();
  expect(one.run).toHaveBeenCalledTimes(1);
});
