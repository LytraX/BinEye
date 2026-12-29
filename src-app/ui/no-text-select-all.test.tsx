import { fireEvent, render, screen } from '@testing-library/react';
import { MenuSurface } from '@ui/menu/menu-surface';
import { addOwnerWindow } from '@ui/owner-window';
import { ValuePopover } from '@ui/popover/value-popover';
import { noTextSelectAll } from './no-text-select-all';

jest.mock('@utils/store/tooltip-settings', () => ({ useShowTooltips: () => true }));

let mockVSCode = false;
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  get isVSCode() {
    return mockVSCode;
  },
}));

/** Whether the browser may do its own, which selects all the text */
const press = (at: Element, options: object = { ctrlKey: true }) =>
  fireEvent.keyDown(at, { key: 'a', code: 'KeyA', ...options });

let stop: () => void;
beforeEach(() => {
  mockVSCode = false;
  stop = noTextSelectAll();
});
afterEach(() => stop());

it('refuses it anywhere but in a field, where a key goes no further too', () => {
  const own = jest.fn();
  render(
    <main>
      <p>Words</p>
      <input aria-label="Text" />
      <textarea aria-label="Lines" readOnly />
      <input type="checkbox" aria-label="Switch" />
      <MenuSurface>
        <button>In a menu</button>
      </MenuSurface>
      <div onKeyDown={e => e.stopPropagation()}>Stops the keys</div>
      <div onKeyDown={own}>Has its own</div>
      <ValuePopover
        anchor={document.body}
        title="Value"
        closeLabel="Close"
        onClose={() => undefined}
      >
        <input aria-label="In the popover" />
      </ValuePopover>
    </main>
  );
  expect(press(document.body)).toBe(false);
  expect(press(document.body, { metaKey: true })).toBe(false);
  for (const text of ['Words', 'In a menu', 'Stops the keys', 'Has its own', 'Value'])
    expect(press(screen.getByText(text))).toBe(false);
  expect(own).toHaveBeenCalledTimes(1);
  expect(press(screen.getByLabelText('Switch'))).toBe(false);
  for (const field of ['Text', 'Lines', 'In the popover'])
    expect(press(screen.getByLabelText(field))).toBe(true);
  expect(press(document.body, {})).toBe(true);
});

it('leaves a page of text to read as the browser has it', () => {
  render(
    <main data-page-scroller>
      <article>A page</article>
    </main>
  );
  expect(press(screen.getByText('A page'))).toBe(true);
});

it('refuses it in the windows that are drawn into, as long as they are', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const win = frame.contentWindow as Window;
  const gone = addOwnerWindow(win);
  expect(press(win.document.body)).toBe(false);
  gone();
  expect(press(win.document.body)).toBe(true);
  frame.remove();
});

it('refuses the text selection that VS Code asks for after it, and no later one', () => {
  const starts = () =>
    fireEvent(document.body, new Event('selectstart', { bubbles: true, cancelable: true }));
  press(document.body);
  expect(starts()).toBe(true);
  mockVSCode = true;
  press(document.body);
  expect(starts()).toBe(false);
  expect(starts()).toBe(true);
});
