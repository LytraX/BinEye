import '@i18n';
import { render } from '@testing-library/react';
import { shortcutManager } from '@services/shortcut-manager';
import { flushHistory, resetHistory, useHistoryStore } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useHistoryControls } from './history-controls';

function Harness() {
  useHistoryControls();
  return (
    <div>
      <textarea data-testid="hex" data-bm-input-keys="" />
      <input data-testid="text" type="text" />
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
