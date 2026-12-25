/** The rows a hex editor asks for (`setView`): those on screen, asked for again when they change */
import { fireEvent, render } from '@testing-library/react';
import { i18n } from '@i18n';
import { ROW_HEIGHT } from '@shared/tools/bitsmixer/hex-layout';
import { HexEditor } from './hex-editor';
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
