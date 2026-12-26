/** The rows a hex editor asks for (`setView`): those on screen, asked for again when they change */
import { fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { ROW_HEIGHT } from '@shared/tools/bitsmixer/hex-layout';
import { HexEditor } from './hex-editor';
import { PatchedBytes } from './patched-bytes';
import type { InputBytes } from './use-input-bytes';

void i18n;

const nothing = () => undefined;
const setView = jest.fn<undefined, number[]>();
const bytes = { length: 4096, byteAt: (i: number) => i & 255 };

/** `useInputBytes` gives a new object at each drawing */
const editor = (maxHeight: number, width = 600) => (
  <HexEditor
    value={{ bytes, setView } as unknown as InputBytes}
    encoding="utf-8"
    width={width}
    maxHeight={maxHeight}
    placeholder=""
    editing={false}
    onEditing={nothing}
    onLeave={nothing}
    onHint={nothing}
  />
);

beforeEach(() => {
  setView.mockClear();
  window.matchMedia = (() => ({
    addEventListener: nothing,
    removeEventListener: nothing,
  })) as never;
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => jest.restoreAllMocks());

it('a drawing with the same rows sets no view', () => {
  const r = render(editor(120));
  expect(setView).toHaveBeenCalledTimes(1);
  r.rerender(editor(120));
  r.rerender(editor(120));
  expect(setView).toHaveBeenCalledTimes(1);
});

it('scrolled, higher or narrower, it sets the view of the rows it then shows', () => {
  const r = render(editor(120));
  const [first, rows, rowBytes] = setView.mock.lastCall ?? [];
  expect([first, rowBytes]).toEqual([0, 16]);
  fireEvent.wheel(r.container.firstElementChild as Element, { deltaY: 5 * ROW_HEIGHT });
  expect(setView.mock.lastCall).toEqual([5, rows, 16]);
  r.rerender(editor(120 + 3 * ROW_HEIGHT));
  expect(setView.mock.lastCall).toEqual([5, rows + 3, 16]);
  r.rerender(editor(120 + 3 * ROW_HEIGHT, 320));
  expect(setView.mock.lastCall).toEqual([5, rows + 3, 8]);
});

describe('a digit typed over a byte not read yet, waiting for its second one', () => {
  const base: (number | undefined)[] = [];
  const typed = (...between: ((keys: Element) => void)[]) => {
    base.length = 0;
    const b = new PatchedBytes(64, i => base[i]);
    const value = { bytes: b, setView, flush: nothing, edited: nothing } as unknown as InputBytes;
    const { container } = render(
      <HexEditor {...editor(120).props} value={value} editing={true} onLeave={nothing} />
    );
    const keys = container.querySelector('textarea') as Element;
    fireEvent.keyDown(keys, { key: 'f' });
    for (const act of between) act(keys);
    base[0] = 0x11;
    fireEvent.keyDown(keys, { key: 'e' });
    return b.toPatch();
  };

  it('is the byte’s first digit when the second comes', () => {
    expect(typed()).toEqual([{ at: 0, delete: 1, hex: 'fe' }]);
  });
  it.each<[string, (keys: Element) => void]>([
    ['Escape', keys => fireEvent.keyDown(keys, { key: 'Escape' })],
    ['the field left', keys => fireEvent.blur(keys)],
    ['an undo', keys => fireEvent.keyDown(keys, { key: 'z', ctrlKey: true })],
  ])('is given up by %s: the next digit is a first one again', (_, between) => {
    expect(typed(between)).toEqual([{ at: 0, delete: 1, hex: 'e1' }]);
  });
});
