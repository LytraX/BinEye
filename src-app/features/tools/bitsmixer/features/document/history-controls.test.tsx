import '@i18n';
import { render } from '@testing-library/react';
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
import { useHistoryControls } from './history-controls';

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
