/** Words' keys, buttons and gestures: what is one step, and when nothing is undone */
import '@i18n';
import { MemoryRouter } from 'react-router';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { WHEEL_REST } from '@features/history/history-gestures';
import { shortcutManager } from '@services/shortcut-manager';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { EditPopper } from '@ui/edit-popper/edit-popper';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import type { NumberSheetV2 } from '@shared/format/words';
import { MainToolbar } from '@/words/features/main-toolbar';
import { openDocument, setActiveSheet, useDocumentStore } from '@/words/stores';
import { applyHistory, flushHistory, useHistoryStore } from '@/words/stores/history';
import { loadHistorySheets } from '@/words/stores/history-test-utils';
import { NumberInput } from './bitnum/number-input';
import { useHistoryControls } from './history-controls';

jest.mock('@assets/wordsicon.svg?react', () => () => null, { virtual: true });
jest.mock('@assets/bitsmixericon.svg?react', () => () => null, { virtual: true });

const doc = () => useDocumentStore.getState();
const number = () => (doc().sheets.na as NumberSheetV2).int;
const set = (int: number) => act(() => doc().setNumberValue('na', BigInt(int)));
const steps = () => useHistoryStore.getState();
const tick = () =>
  act(() => new Promise<void>(resolve => queueMicrotask(() => queueMicrotask(resolve))));

/** How many steps there are to undo; all are undone */
function undoAll(): number {
  let count = 0;
  act(() => {
    while (applyHistory('undo')) count++;
  });
  return count;
}

/** jsdom has no PointerEvent */
function pointer(type: string, target: Element | Document, init: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
  Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: 'mouse' } });
  act(() => void target.dispatchEvent(event));
}

function Harness() {
  useHistoryControls();
  return (
    <>
      <MainToolbar />
      <input
        data-testid="field"
        type="text"
        onBlur={() => doc().setNumberWord('na', 8, 1, 0xabn)}
      />
      <button data-testid="elsewhere">elsewhere</button>
    </>
  );
}

const onKey = (event: KeyboardEvent) => shortcutManager.handleKeyDown(event);

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  window.addEventListener('keydown', onKey);
  loadHistorySheets();
  openDocument(doc().getDocument(), { name: 'A.words.bineye', path: 'C:\\A.words.bineye' });
  setActiveSheet('na');
  render(<Harness />, { wrapper: MemoryRouter });
});
afterEach(() => {
  window.removeEventListener('keydown', onKey);
  jest.useRealTimers();
});

describe('one gesture, one step', () => {
  it('a press, with its pauses and the click after it', () => {
    pointer('pointerdown', document.body);
    set(1);
    act(() => jest.advanceTimersByTime(5000));
    set(2);
    expect(steps().undo).toBeUndefined();
    pointer('pointerup', document.body);
    // The click comes in the same task
    set(3);
    act(() => jest.advanceTimersByTime(0));
    expect(steps().undo).toBeDefined();
    expect(undoAll()).toBe(1);
    expect(number()).toBe(0xff00n);
  });

  it('two presses are two', () => {
    for (const int of [1, 2]) {
      pointer('pointerdown', document.body);
      set(int);
      pointer('pointerup', document.body);
      // The next press comes before the last one's timer
    }
    act(() => jest.advanceTimersByTime(0));
    expect(undoAll()).toBe(2);
  });

  it('a press let go outside the window ends with the next move', () => {
    pointer('pointerdown', document.body);
    set(1);
    pointer('pointermove', document.body, { buttons: 0 });
    act(() => jest.advanceTimersByTime(0));
    set(2);
    flushHistory();
    expect(undoAll()).toBe(2);
  });

  it('a press goes on after another window takes the focus, while its button is down', async () => {
    pointer('pointerdown', document.body);
    set(1);
    act(() => void window.dispatchEvent(new Event('blur')));
    act(() => jest.advanceTimersByTime(0));
    for (const int of [2, 3]) {
      pointer('pointermove', document.body, { buttons: 1 });
      set(int);
      await tick();
    }
    pointer('pointerup', document.body);
    act(() => jest.advanceTimersByTime(0));
    expect(undoAll()).toBe(2);

    // Let go meanwhile: what comes next is another edit
    pointer('pointerdown', document.body);
    act(() => void window.dispatchEvent(new Event('blur')));
    act(() => jest.advanceTimersByTime(0));
    for (const int of [4, 5]) {
      pointer('pointermove', document.body, { buttons: 0 });
      set(int);
      await tick();
    }
    expect(undoAll()).toBe(2);
  });

  it('a press that a typed name is taken after: what it did, the name, then its click', () => {
    render(<EditPopper />);
    const onConfirm = () => set(2);
    const anchorEl = screen.getByTestId('elsewhere');
    const { openPopper } = useEditPopperStore.getState();
    act(() => openPopper({ anchorEl, takesOnLeave: true, onConfirm, onClose: jest.fn() }));
    fireEvent.change(document.activeElement as Element, { target: { value: 'typed' } });
    pointer('pointerdown', anchorEl);
    set(1);
    pointer('pointerup', anchorEl);
    fireEvent.mouseUp(anchorEl);
    set(3);
    act(() => jest.advanceTimersByTime(0));
    const undone = [3, 2, 1].map(() => {
      act(() => void applyHistory('undo'));
      return Number(number());
    });
    expect(undone).toEqual([2, 1, 0xff00]);
  });

  it('a press that ends a field’s edit: the edit, then what the press does', () => {
    const field = screen.getByTestId('field');
    act(() => field.focus());
    pointer('pointerdown', document.body);
    act(() => field.blur());
    set(1);
    pointer('pointerup', document.body);
    act(() => jest.advanceTimersByTime(0));
    act(() => void applyHistory('undo'));
    expect(number()).toBe(0xab00n);
    expect(undoAll()).toBe(1);
  });

  it('a press that writes before the focus leaves a field that writes nothing', () => {
    act(() => screen.getByTestId('elsewhere').focus());
    pointer('pointerdown', document.body);
    set(1);
    act(() => screen.getByTestId('elsewhere').blur());
    set(2);
    pointer('pointerup', document.body);
    act(() => jest.advanceTimersByTime(0));
    expect(undoAll()).toBe(1);
  });

  it('a held key, and two presses of it', async () => {
    const key = (type: 'keyDown' | 'keyUp', repeat = false) =>
      fireEvent[type](document.body, { key: 'ArrowUp', code: 'ArrowUp', repeat });
    key('keyDown');
    set(1);
    await tick();
    for (const int of [2, 3]) {
      key('keyDown', true);
      set(int);
      await tick();
    }
    key('keyUp');
    expect(undoAll()).toBe(1);
    for (const int of [1, 2]) {
      key('keyDown');
      set(int);
      key('keyUp');
    }
    expect(undoAll()).toBe(2);
  });

  it('a run of wheel ticks, until it rests', async () => {
    for (const int of [1, 2, 3]) {
      fireEvent.wheel(document.body);
      set(int);
      await tick();
      act(() => jest.advanceTimersByTime(WHEEL_REST - 1));
    }
    expect(steps().undo).toBeUndefined();
    act(() => jest.advanceTimersByTime(1));
    fireEvent.wheel(document.body);
    set(4);
    act(() => jest.advanceTimersByTime(WHEEL_REST));
    expect(undoAll()).toBe(2);
  });
});

describe('undo’s keys and buttons', () => {
  const ctrl = (key: string, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key, ctrlKey: true, ...init });
  const button = (name: string) => screen.getByRole('button', { name });

  it('undo and redo, and say what they would do', async () => {
    expect(button('Undo')).toBeDisabled();
    expect(button('Redo')).toBeDisabled();
    set(1);
    await tick();
    fireEvent.click(button('Undo Edit Number A'));
    expect(number()).toBe(0xff00n);
    ctrl('y');
    expect(number()).toBe(1n);
    ctrl('z');
    expect(number()).toBe(0xff00n);
    ctrl('Z', { shiftKey: true });
    expect(number()).toBe(1n);
    expect(button('Redo')).toBeDisabled();
  });

  it('do nothing in a field, during a press or under a dialog', async () => {
    set(1);
    await tick();
    screen.getByTestId('field').focus();
    ctrl('z');
    expect(number()).toBe(1n);
    act(() => screen.getByTestId('elsewhere').focus());
    act(() => void applyHistory('undo'));
    act(() => void applyHistory('redo'));

    const before = number();
    pointer('pointerdown', document.body);
    ctrl('z');
    expect(number()).toBe(before);
    pointer('pointerup', document.body);
    act(() => jest.advanceTimersByTime(0));

    act(() => useDialogStore.getState().openDialog({ title: 'Close?', content: '' }));
    ctrl('z');
    expect(number()).toBe(before);
    act(() => useDialogStore.getState().closeDialog());
    ctrl('z');
    expect(number()).not.toBe(before);
  });

  it('are the document’s in a number sheet’s field, until a text is typed there', async () => {
    const props = { sheetId: 'na', type: 'integer', bits: 32, base: 10, index: 0 } as const;
    render(<NumberInput {...props} focused intValue={1n} useCase="main" />);
    render(<NumberInput {...props} focused={false} base={16} intValue={1n} useCase="main" />);
    const [field, readOnly] = screen.getAllByDisplayValue('1');
    for (const each of [field, readOnly]) {
      set(1);
      await tick();
      each.focus();
      ctrl('z', { code: 'KeyZ' });
      expect(number()).toBe(0xff00n);
    }
    set(1);
    await tick();
    field.focus();
    fireEvent.change(field, { target: { value: '12' } });
    ctrl('z', { code: 'KeyZ' });
    expect(number()).toBe(1n);
    // Back at the stored value, nothing is being typed
    fireEvent.change(field, { target: { value: '1' } });
    ctrl('z', { code: 'KeyZ' });
    expect(number()).toBe(0xff00n);
  });
});
