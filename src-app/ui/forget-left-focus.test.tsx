import { fireEvent, render, screen } from '@testing-library/react';
import { forgetLeftFocus } from './forget-left-focus';

const { body } = document;
const stops: (() => void)[] = [];

/** What VS Code does around the page: the focus given back before a command */
function vscode() {
  let last: Element | null = null;
  /** Between which elements the last one was when it had the focus */
  let beside: (Element | null)[] = [];
  const focusIn = () => {
    const { activeElement } = document;
    if (!activeElement || activeElement === body) return;
    last = activeElement;
    beside = [last.previousElementSibling, last.nextElementSibling];
  };
  window.addEventListener('focusin', focusIn);
  stops.push(() => window.removeEventListener('focusin', focusIn));
  return {
    beside: () => beside,
    /** What the command acts on */
    command: () => {
      if (document.activeElement === body && last?.isConnected && last instanceof HTMLElement)
        last.focus();
      return document.activeElement;
    },
  };
}

/** Every focus event that a listener of the page hears */
function listen() {
  const heard: string[] = [];
  const note = ({ type, target }: Event) => {
    if (target !== window) heard.push(`${type} ${(target as Element).id}`);
  };
  for (const type of ['focusin', 'focusout', 'focus', 'blur']) {
    window.addEventListener(type, note, true);
    stops.push(() => window.removeEventListener(type, note, true));
  }
  return heard;
}

const get = (id: string) => screen.getByTestId(id);

/** A press that starts a drag: the browser moves no focus, the page takes it away */
function press(at: Element, { release = true } = {}) {
  fireEvent.pointerDown(at);
  (document.activeElement as HTMLElement).blur();
  if (release) fireEvent.pointerUp(body);
}

const page = () => {
  const code = vscode();
  stops.push(forgetLeftFocus(window));
  const heard = listen();
  render(
    <main>
      <textarea id="field" data-testid="field" defaultValue="typed" />
      <div id="sheet" data-testid="sheet">
        <button data-testid="button">Button</button>
        <span data-testid="title">Title</span>
        <svg>
          <path data-testid="wire" />
        </svg>
      </div>
    </main>
  );
  return { code, heard };
};

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

it('is given back to a field without it, and to nothing after a press elsewhere', () => {
  const alone = vscode();
  render(<textarea data-testid="alone" />);
  get('alone').focus();
  press(body);
  expect(alone.command()).toBe(get('alone'));
  get('alone').blur();

  const { code } = page();
  for (const at of ['title', 'sheet', 'wire']) {
    get('field').focus();
    press(get(at));
    expect(code.command()).toBe(body);
  }
  get('field').focus();
  press(body);
  expect(code.command()).toBe(body);
  expect(body.querySelector('span[tabindex]')).toBeNull();
});

it('had it at the place pressed, from where Tab goes on', () => {
  const { code } = page();
  get('field').focus();
  press(get('title'));
  expect(code.beside()).toEqual([get('button'), get('title')]);
  get('field').focus();
  press(get('wire'));
  expect(code.beside()).toEqual([get('title'), get('wire').parentElement]);
});

it('says nothing of it to the page', () => {
  const { heard } = page();
  get('field').focus();
  press(get('title'), { release: false });
  const before = [...heard];
  expect(before).toContain('focusin field');
  fireEvent.pointerUp(body);
  expect(heard).toEqual(before);
});

it('a field left by Enter is forgotten when a key with Ctrl or Cmd comes', () => {
  const { code } = page();
  for (const option of [{ ctrlKey: true }, { metaKey: true }]) {
    get('field').focus();
    get('field').blur();
    fireEvent.keyDown(body, { key: 'Tab' });
    fireEvent.keyDown(body, { key: 'v', ...option });
    expect(code.command()).toBe(body);
    expect(code.beside()).toEqual([get('field'), get('sheet')]);
  }
});

it('leaves the focus with what has it, and with a field that another one follows', () => {
  const { code } = page();
  get('field').focus();
  fireEvent.pointerDown(get('field'));
  fireEvent.pointerUp(get('field'));
  fireEvent.keyDown(get('field'), { key: 'v', ctrlKey: true });
  expect(code.command()).toBe(get('field'));
  press(get('title'));
  get('button').focus();
  fireEvent.pointerDown(get('button'));
  fireEvent.pointerUp(get('button'));
  expect(code.command()).toBe(get('button'));
});

it('takes the caret out of the field left, and leaves a text selected elsewhere', () => {
  page();
  const selection = document.getSelection();
  get('field').focus();
  press(get('sheet'), { release: false });
  // Where the page sees a caret in the field
  selection?.collapse(screen.getByRole('main'), 0);
  fireEvent.pointerUp(body);
  expect(selection?.rangeCount).toBe(0);

  get('field').focus();
  press(get('title'), { release: false });
  selection?.selectAllChildren(get('title'));
  // jsdom moves the selection with every focus, as browsers don't
  const clear = jest.spyOn(Selection.prototype, 'removeAllRanges');
  fireEvent.pointerUp(body);
  expect(clear).not.toHaveBeenCalled();
  clear.mockRestore();
});
