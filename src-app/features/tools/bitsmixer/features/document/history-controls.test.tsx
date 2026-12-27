import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AmountStepper } from '@ui/controls/amount-stepper/amount-stepper';
import { addOwnerWindow, type OwnerWindow } from '@ui/owner-window';
import { shortcutManager } from '@services/shortcut-manager';
import {
  applyHistory,
  flushHistory,
  historyTyping,
  onHistoryChange,
  resetHistory,
  useHistoryStore,
} from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { installWindowHistory, useHistoryControls } from './history-controls';

function Harness() {
  useHistoryControls();
  return (
    <div>
      <textarea data-testid="hex" data-bm-input-keys="" />
      <input data-testid="text" type="text" />
      <div data-picker>
        <input data-testid="picker" type="search" aria-label="Search operations" />
      </div>
      <div data-popover="encoding">
        <input data-testid="encoding" type="text" aria-label="Search encodings" />
      </div>
      <div data-library>
        <input data-testid="library" type="text" aria-label="Search chains" />
      </div>
      <div data-node-canvas-node="op1">
        <input data-testid="param" type="text" data-bm-param="key" aria-label="Key" />
      </div>
    </div>
  );
}

const onWindow = (event: KeyboardEvent) => shortcutManager.handleKeyDown(event);

beforeEach(() => {
  window.addEventListener('keydown', onWindow);
});
afterEach(() => {
  window.removeEventListener('keydown', onWindow);
});

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function twoSteps(): string {
  resetHistory();
  const id = useSheetStore.getState().addNode({ kind: 'monitor.hex' }, { x: 0, y: 0 });
  flushHistory();
  useSheetStore.getState().moveNode(id, 10, 10);
  flushHistory();
  return id;
}

it('runs the sheet’s undo and redo from the Input’s hex editor, whose own undo is empty', () => {
  const { getByTestId } = render(<Harness />);
  const id = twoSteps();
  const hex = getByTestId('hex');
  const node = () => useSheetStore.getState().nodes.find(n => n.id === id);

  press(hex, { key: 'z', ctrlKey: true });
  expect(node()).toMatchObject({ x: 0, y: 0 });
  press(hex, { key: 'Z', ctrlKey: true, shiftKey: true });
  expect(node()).toMatchObject({ x: 10, y: 10 });
  press(hex, { key: 'z', ctrlKey: true });
  press(hex, { key: 'y', ctrlKey: true });
  expect(node()).toMatchObject({ x: 10, y: 10 });
  expect(useHistoryStore.getState().redo).toBeUndefined();
});

describe('an arrow held in a stepper', () => {
  const amount = (id: string) => {
    const node = useSheetStore.getState().nodes.find(n => n.id === id);
    return node?.kind === 'op' ? node.params.frame : undefined;
  };
  const Stepper = ({ id }: { id: string }) => {
    useHistoryControls();
    const shown = useSheetStore(() => Number(amount(id) ?? 1));
    return (
      <AmountStepper
        control={{ max: 48, disabled: false, shown, clampedFrom: null }}
        min={1}
        typeable
        onAmount={n => useSheetStore.getState().setParam(id, 'frame', n)}
      />
    );
  };
  const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
  const start = () => {
    resetHistory();
    const id = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'image.file.decode' }, { x: 0, y: 0 });
    flushHistory();
    render(<Stepper id={id} />);
    const field = screen.getByRole('textbox');
    act(() => field.focus());
    const arrow = (type: 'keyDown' | 'keyUp', repeat = false, key = 'ArrowUp') =>
      fireEvent[type](field, { key, code: key, repeat });
    const undone = () => {
      fireEvent.keyDown(field, { key: 'z', code: 'KeyZ', ctrlKey: true });
      fireEvent.keyUp(field, { key: 'z', code: 'KeyZ', ctrlKey: true });
      return amount(id) ?? 1;
    };
    return { id, field, arrow, undone };
  };

  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  it('is one step, with the repeats that wait as the key is let go', async () => {
    const { id, arrow, undone } = start();
    arrow('keyDown');
    await pass(400);
    for (let i = 0; i < 20; i++) {
      arrow('keyDown', true);
      await pass(35);
    }
    arrow('keyDown', true);
    arrow('keyUp');
    await pass(100);
    expect(amount(id)).toBe(23);
    arrow('keyDown', false, 'ArrowDown');
    arrow('keyUp', false, 'ArrowDown');
    await pass(100);
    expect([amount(id), undone(), undone()]).toEqual([22, 23, 1]);
    expect(useHistoryStore.getState().undo).toMatchObject({ name: { action: 'addNode' } });
  });

  it('ends at a press elsewhere, at another key and at undo’s', async () => {
    const { id, field, arrow, undone } = start();
    for (const end of [
      () => fireEvent.pointerDown(document.body),
      () =>
        fireEvent.keyDown(field, { key: 'Shift', code: 'ShiftLeft' }) &&
        fireEvent.keyDown(field, { key: 'Home', code: 'Home' }),
    ]) {
      arrow('keyDown');
      await pass(40);
      arrow('keyDown', true);
      await pass(40);
      end();
    }
    expect([amount(id), undone(), undone()]).toEqual([5, 3, 1]);
    arrow('keyDown');
    await pass(40);
    expect([amount(id), undone()]).toEqual([2, 1]);
  });
});

it('leaves undo to a text field’s own history', () => {
  const { getByTestId } = render(<Harness />);
  const id = twoSteps();
  const text = getByTestId('text');

  const event = press(text, { key: 'z', ctrlKey: true });
  expect(event.defaultPrevented).toBe(false);
  expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({ x: 10, y: 10 });
});

it('does not undo when another handler took the key', () => {
  const { container } = render(<Harness />);
  const id = twoSteps();
  const taker = (event: KeyboardEvent) => event.preventDefault();
  container.addEventListener('keydown', taker);
  press(container, { key: 'z', ctrlKey: true });
  container.removeEventListener('keydown', taker);
  expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({ x: 10, y: 10 });
});

describe('in another window the app draws into', () => {
  let win: OwnerWindow;
  let unlist: () => void;
  let stop: () => void;
  beforeEach(() => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    win = frame.contentWindow as OwnerWindow;
    stop = installWindowHistory(win);
    win.document.body.innerHTML =
      '<div data-node-canvas-node="x"><input type="text" data-bm-param="key" aria-label="Key" /></div><p>x</p>';
    unlist = addOwnerWindow(win);
  });
  afterEach(() => {
    stop();
    unlist();
    win.frameElement?.remove();
  });
  const field = () => win.document.querySelector('input') as HTMLInputElement;
  const chord = (target: Element, init: KeyboardEventInit) => {
    const event = new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const place = (id: string) => useSheetStore.getState().nodes.find(n => n.id === id);

  it('undoes and redoes the sheet, and leaves a text field its own undo', () => {
    render(<Harness />);
    const id = twoSteps();
    const ground = win.document.querySelector('p') as Element;
    expect(chord(ground, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(place(id)).toMatchObject({ x: 0, y: 0 });
    chord(ground, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(place(id)).toMatchObject({ x: 10, y: 10 });
    expect(chord(field(), { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(place(id)).toMatchObject({ x: 10, y: 10 });
  });

  it('makes one step of typing in a field, named after it, ended by a press in the page', async () => {
    render(<Harness />);
    resetHistory();
    const op = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'bits.logic.xor' }, { x: 0, y: 0 });
    flushHistory();
    const added = useHistoryStore.getState().undo;
    for (const hex of ['0a', '0a0b', '0a0b0c']) {
      field().dispatchEvent(new win.Event('input', { bubbles: true }));
      useSheetStore.getState().setParam(op, 'key', { hex });
      await tick();
    }
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(useHistoryStore.getState().undo?.name).toMatchObject({
      action: 'setParam',
      subject: 'Key',
    });
    expect(applyHistory('undo')).toBe(true);
    // All three were the one step: the node is as it was added
    expect(useHistoryStore.getState().undo?.id).toBe(added?.id);
  });

  it('works there without the page’s controls, the page’s own keys then doing nothing', () => {
    const { unmount } = render(<Harness />);
    const id = twoSteps();
    unmount();
    expect(press(document.body, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(place(id)).toMatchObject({ x: 10, y: 10 });
    const ground = win.document.querySelector('p') as Element;
    chord(ground, { key: 'z', ctrlKey: true });
    expect(place(id)).toMatchObject({ x: 0, y: 0 });
    stop();
    chord(ground, { key: 'y', ctrlKey: true });
    expect(place(id)).toMatchObject({ x: 0, y: 0 });
  });
});

const tick = () => new Promise<void>(resolve => queueMicrotask(() => queueMicrotask(resolve)));

describe('typing that does not edit the document', () => {
  it.each(['picker', 'encoding', 'library'])(
    'in the %s search box leaves the steps, the redo and the host alone',
    async name => {
      const { getByTestId } = render(<Harness />);
      const id = twoSteps();
      expect(applyHistory('undo')).toBe(true);
      const before = useHistoryStore.getState();
      const told = jest.fn();
      const off = onHistoryChange(told);
      const box = getByTestId(name) as HTMLInputElement;
      for (const text of ['s', 'sh', 'sha']) {
        box.value = text;
        box.dispatchEvent(new Event('input', { bubbles: true }));
        await tick();
      }
      press(box, { key: 'Escape' });
      flushHistory();
      off();
      expect(told).not.toHaveBeenCalled();
      expect(useHistoryStore.getState().undo).toBe(before.undo);
      expect(useHistoryStore.getState().redo).toBe(before.redo);
      expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({ x: 0, y: 0 });
      expect(applyHistory('redo')).toBe(true);
    }
  );

  it('in a parameter opens its step at the first change of the document', async () => {
    const { getByTestId } = render(<Harness />);
    resetHistory();
    const op = useSheetStore
      .getState()
      .addNode({ kind: 'op', op: 'bits.logic.xor' }, { x: 0, y: 0 });
    flushHistory();
    const seen: number[] = [];
    const off = onHistoryChange(step => step && seen.push(step.id));
    const field = getByTestId('param') as HTMLInputElement;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    expect(seen).toEqual([]);
    useSheetStore.getState().setParam(op, 'key', { hex: '0a' });
    await tick();
    expect(seen).toHaveLength(1);
    expect(useHistoryStore.getState().undo?.name.action).toBe('setParam');
    flushHistory();
    off();
    expect(seen).toHaveLength(1);
  });

  it('in a field that announces its own typing after the capture listener opens nothing until the document changes', async () => {
    const { getByTestId } = render(<Harness />);
    const id = twoSteps();
    expect(applyHistory('undo')).toBe(true);
    const before = useHistoryStore.getState();
    const seen: number[] = [];
    const off = onHistoryChange(step => step && seen.push(step.id));
    const field = getByTestId('param') as HTMLInputElement;
    // the browser runs the capture-phase listener first, then the field's own handler
    field.dispatchEvent(new Event('input', { bubbles: true }));
    historyTyping(field);
    await tick();
    flushHistory();
    expect(seen).toEqual([]);
    expect(useHistoryStore.getState().redo).toBe(before.redo);
    expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({ x: 0, y: 0 });
    off();
  });
});

describe('the desktop’s Edit menu', () => {
  const host = globalThis as { __bmHistoryMenu?: jest.Mock };
  /** What the menu does now: a field's own undo, else the sheet's with what it has */
  let menu: jest.Mock;
  const last = () => menu.mock.lastCall;
  let win: OwnerWindow;
  let focused: boolean;
  let closeWindow: () => void;

  beforeEach(() => {
    menu = jest.fn(() => Promise.resolve());
    host.__bmHistoryMenu = menu;
    const frame = document.createElement('iframe');
    document.body.append(frame);
    win = frame.contentWindow as OwnerWindow;
    focused = false;
    win.document.hasFocus = () => focused;
    win.document.body.innerHTML = '<input type="text" /><button>b</button>';
    const unlist = addOwnerWindow(win);
    const off = installWindowHistory(win);
    closeWindow = () => {
      off();
      unlist();
      frame.remove();
    };
  });
  afterEach(() => {
    closeWindow();
    delete host.__bmHistoryMenu;
  });
  /** The window to the front, or back behind the page's */
  const front = (on: boolean) => {
    focused = on;
    win.dispatchEvent(new win.Event(on ? 'focus' : 'blur'));
  };

  it('acts in the other window too: its field’s own undo, elsewhere the sheet’s', () => {
    render(<Harness />);
    twoSteps();
    front(true);
    expect(last()).toEqual([false, true, false]);
    (win.document.querySelector('input') as HTMLElement).focus();
    expect(last()).toEqual([true, true, false]);
    (win.document.querySelector('button') as HTMLElement).focus();
    expect(last()).toEqual([false, true, false]);
  });

  it('is the sheet’s in the other window while the page shows another tool, not in the page', () => {
    const { unmount } = render(<Harness />);
    const id = twoSteps();
    unmount();
    expect(last()?.[0]).toBe(true);
    front(true);
    expect(last()).toEqual([false, true, false]);
    window.dispatchEvent(new CustomEvent('bineye-history', { detail: 'undo' }));
    expect(useSheetStore.getState().nodes.find(n => n.id === id)).toMatchObject({ x: 0, y: 0 });
    front(false);
    expect(last()?.[0]).toBe(true);
    closeWindow();
    expect(last()).toEqual([true, false, false]);
    // Nobody follows any more
    const calls = menu.mock.calls.length;
    applyHistory('redo');
    expect(menu.mock.calls).toHaveLength(calls);
    closeWindow = () => undefined;
  });
});
