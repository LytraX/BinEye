/** When Ctrl+V is the sheet's, and when what is pasted belongs to what the user is in */
import '@i18n';
import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useClipboardKind } from '@ui/clipboard-kind';
import { Popover } from '@ui/popover/popover';
import { TabStrip } from '@ui/tab-strip';
import { pasteOnSheet } from './paste-command';
import { takeKeys } from './selection-keys';
import { useSheetClipboard } from './sheet-clipboard';
import { setUpPage } from './several-nodes-test-utils';

const mockSnack = jest.fn<undefined, [string]>();
jest.mock('@shared/ui/snack', () => ({ showSnack: (text: string) => mockSnack(text) }));
jest.mock('@utils/store/tooltip-settings', () => ({ useShowTooltips: () => true }));

let mockVSCode = false;
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  get isVSCode() {
    return mockVSCode;
  },
}));

/** The nodes selected, and what is done with them */
let selected: string[] = [];
const copying = {
  any: () => selected.length > 0,
  selected: () => selected,
  copy: jest.fn(() => 'the nodes'),
  remove: jest.fn(),
  duplicate: jest.fn(),
};
const onPaste = jest.fn<boolean | Promise<boolean>, [DataTransfer, unknown]>(() => true);
let sheet = 1;
const current = () => sheet;
let show: (more: { popover?: boolean; behind?: boolean }) => void;

function Page() {
  const canvas = useRef<HTMLDivElement>(null);
  const [{ popover = false, behind = false }, setMore] = useState<Parameters<typeof show>[0]>({});
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  show = more => act(() => setMore(more));
  useSheetClipboard(canvas, onPaste, current, copying);
  return (
    <main>
      <TabStrip
        tabs={['One', 'Two'].map(title => ({ id: title, title }))}
        activeId="One"
        onActivate={() => undefined}
        onClose={() => undefined}
        closable
        closeLabel="Close"
        label="Sheets"
      />
      <button ref={setAnchor}>Beside</button>
      <div data-side-panel="ops" data-picker-list-wrap>
        <input aria-label="Search" />
        <div role="listitem" tabIndex={-1}>
          Entry
        </div>
      </div>
      <div data-side-panel="monitors">
        <div tabIndex={0} aria-label="Shown value" />
        <p>Its text</p>
      </div>
      <div style={{ visibility: behind ? 'hidden' : undefined }}>
        <div ref={canvas} data-node-canvas-container data-testid="canvas">
          <div data-node-canvas-node="a" data-testid="node" tabIndex={-1}>
            <input aria-label="Text" />
            <textarea aria-label="Lines" />
            <div contentEditable suppressContentEditableWarning aria-label="Rich" />
            <select aria-label="Choice" />
            <input type="checkbox" aria-label="Switch" />
            <button>In the node</button>
            <div tabIndex={0} aria-label="Left editor" />
            <div tabIndex={0} role="tree" aria-label="View" />
            <i>Plain</i>
          </div>
        </div>
      </div>
      <Popover open={popover} anchorEl={anchor} onDismiss={() => undefined}>
        <p>Open</p>
      </Popover>
    </main>
  );
}

const canvas = () => screen.getByTestId('canvas');

/** A press, the focus it moves and its release */
function click(element: Element) {
  fireEvent.pointerDown(element);
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    element.closest<HTMLElement>('[tabindex], input, textarea, select, button')?.focus();
  });
  fireEvent.pointerUp(element);
}

/** Ctrl+V as the browser gives it: whether the sheet took it, and at what place */
function paste(target: Element = document.activeElement ?? document.body) {
  onPaste.mockClear();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { files: [] } });
  fireEvent(target, event);
  expect(event.defaultPrevented).toBe(onPaste.mock.calls.length > 0);
  return onPaste.mock.calls.length > 0;
}

/** Whether WebKit is told that the page takes a paste here */
function takesBefore() {
  const event = new Event('beforepaste', { bubbles: true, cancelable: true });
  fireEvent(document.activeElement ?? document.body, event);
  return event.defaultPrevented;
}

beforeAll(setUpPage);
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  selected = [];
  jest.clearAllMocks();
  // jsdom lays nothing out
  document.elementFromPoint = (x: number) => (x < 100 ? canvas() : document.body);
  render(<Page />);
});

it('is the sheet’s before anything is pressed', () => {
  expect(paste()).toBe(true);
  expect(takesBefore()).toBe(true);
});

it.each([
  ['the empty canvas', () => canvas()],
  ['a node', () => screen.getByTestId('node')],
  ['a node’s text', () => screen.getByText('Plain')],
  ['a node’s button', () => screen.getByText('In the node')],
  ['a checkbox', () => screen.getByLabelText('Switch')],
  ['a sheet’s tab', () => screen.getByRole('tab', { name: /One/ })],
  ['a button beside the sheet', () => screen.getByText('Beside')],
  ['an entry of the operations', () => screen.getByText('Entry')],
  ['a side panel', () => screen.getByText('Its text')],
])('is the sheet’s after a press on %s', (_, element) => {
  click(element());
  expect(paste()).toBe(true);
  expect(takesBefore()).toBe(true);
});

it.each(['Text', 'Lines', 'Rich', 'Choice', 'Search', 'Left editor', 'View', 'Shown value'])(
  'stays with %s, and is the sheet’s again once the sheet is pressed',
  label => {
    const element = screen.getByLabelText(label);
    // jsdom knows no editable text
    if (label === 'Rich') {
      element.tabIndex = 0;
      Object.defineProperty(element, 'isContentEditable', { value: true });
    }
    click(element);
    expect(paste()).toBe(false);
    expect(takesBefore()).toBe(false);
    click(canvas());
    expect(paste()).toBe(true);
  }
);

describe('with nodes selected', () => {
  beforeEach(() => void (selected = ['a']));
  const focused = () => document.activeElement ?? document.body;
  const clipboardData = { setData: () => undefined };
  /** Whether each was taken from the page */
  const keys = () => ({
    copy: !fireEvent.copy(focused(), { clipboardData }),
    cut: !fireEvent.cut(focused(), { clipboardData }),
    duplicate: !fireEvent.keyDown(focused(), { key: 'd', code: 'KeyD', ctrlKey: true }),
    paste: paste(),
  });
  const ALL = { copy: true, cut: true, duplicate: true, paste: true };
  const NONE = { copy: false, cut: false, duplicate: false, paste: false };

  it.each(['View', 'Shown value', 'Left editor'])('all four are the sheet’s in: %s', label => {
    click(screen.getByLabelText(label));
    expect(keys()).toEqual(ALL);
    expect(copying.copy.mock.calls).toEqual([[['a']], [['a']]]);
    expect(copying.remove.mock.calls).toEqual([[['a']]]);
    expect(copying.duplicate.mock.calls).toEqual([[['a']]]);
  });

  it.each(['Text', 'Lines', 'Search'])('a field keeps them: %s', label => {
    click(screen.getByLabelText(label));
    expect(keys()).toEqual(NONE);
  });

  it('what is selected in a view is what the user copies, until the sheet is gone to', () => {
    const view = screen.getByLabelText('View');
    view.setAttribute('data-part-selected', '');
    click(view);
    expect(keys()).toEqual({ ...ALL, copy: false, cut: false });
    act(() => void takeKeys(canvas()));
    expect(keys()).toEqual(ALL);
    click(view);
    click(screen.getByTestId('node'));
    expect(keys()).toEqual(ALL);
  });

  it('what is selected in the page�s text is copied, not what is in a field that was left', () => {
    click(screen.getByTestId('node'));
    const selection = document.getSelection();
    selection?.selectAllChildren(screen.getByText('Its text'));
    expect(keys()).toEqual({ ...ALL, copy: false, cut: false });
    selection?.removeAllRanges();
    // As a browser shows what is selected in a field
    const type = jest.spyOn(Selection.prototype, 'type', 'get').mockReturnValue('Range');
    expect(keys()).toEqual(ALL);
    type.mockRestore();
  });

  it('Ctrl+D never reaches the browser, also where nothing is duplicated', () => {
    show({ popover: true });
    expect(keys()).toEqual({ ...NONE, duplicate: true });
    expect(copying.duplicate).not.toHaveBeenCalled();
    show({ behind: true });
    expect(keys()).toEqual(NONE);
  });
});

it('is the sheet’s after a press on it that left the focus in the operations’ search', () => {
  const search = screen.getByLabelText<HTMLInputElement>('Search');
  const pressNode = () => {
    fireEvent.pointerDown(screen.getByTestId('node'));
    fireEvent.pointerUp(screen.getByTestId('node'));
  };
  click(search);
  pressNode();
  expect(search).toHaveFocus();
  // Another window is gone to for something to copy, and the focus comes back
  act(() => {
    fireEvent.blur(window);
    fireEvent.focusIn(search);
    fireEvent.focusIn(search);
  });
  fireEvent.keyDown(search, { key: 'Control', ctrlKey: true });
  expect(takesBefore()).toBe(true);
  expect(paste()).toBe(true);
  // Typed in again, by a press or without one
  pressNode();
  fireEvent.keyDown(search, { key: 'a', ctrlKey: true });
  expect(paste()).toBe(false);
  pressNode();
  click(search);
  expect(paste()).toBe(false);
  // Or by a shortcut that goes there
  pressNode();
  act(() => {
    fireEvent.keyDown(search, { key: 'k', ctrlKey: true });
    search.blur();
    search.focus();
  });
  expect(paste()).toBe(false);
});

it('is the sheet’s once a field is left and nothing has the focus', () => {
  click(screen.getByLabelText('Text'));
  act(() => (document.activeElement as HTMLElement).blur());
  expect(paste()).toBe(true);
});

it('isn’t the sheet’s with something open over it, or with another page shown', () => {
  show({ popover: true });
  expect(paste()).toBe(false);
  show({ behind: true });
  expect(paste()).toBe(false);
  show({});
  expect(paste()).toBe(true);
});

it('does nothing while a button is held, nor for the middle button of Linux', () => {
  fireEvent.pointerDown(canvas(), { button: 0 });
  expect(paste()).toBe(false);
  fireEvent.pointerUp(canvas(), { button: 0 });
  expect(paste()).toBe(true);
  jest.useFakeTimers();
  fireEvent.pointerDown(canvas(), { button: 1 });
  fireEvent.pointerUp(canvas(), { button: 1 });
  expect(paste()).toBe(false);
  jest.runAllTimers();
  jest.useRealTimers();
  expect(paste()).toBe(true);
});

it('leaves a paste that another took', () => {
  const take = (e: Event) => e.preventDefault();
  document.body.addEventListener('paste', take);
  onPaste.mockClear();
  fireEvent.paste(document.body, { clipboardData: { files: [] } });
  document.body.removeEventListener('paste', take);
  expect(onPaste).not.toHaveBeenCalled();
});

it('keeps the key held down from pasting again and again, on the sheet alone', () => {
  const held = () => fireEvent.keyDown(document.activeElement ?? document.body, repeated);
  const repeated = { key: 'v', code: 'KeyV', ctrlKey: true, repeat: true };
  expect(held()).toBe(false);
  click(screen.getByLabelText('Text'));
  expect(held()).toBe(true);
});

it('says where the pointer is over the sheet, and nothing when it’s elsewhere', () => {
  const place = () => {
    paste();
    return onPaste.mock.calls[0][1];
  };
  expect(place()).toBeNull();
  fireEvent.pointerMove(canvas(), { clientX: 30, clientY: 40 });
  expect(place()).toEqual({ x: 30, y: 40 });
  fireEvent.pointerMove(document.body, { clientX: 300, clientY: 40 });
  expect(place()).toBeNull();
  fireEvent.pointerMove(canvas(), { clientX: 30, clientY: 40 });
  fireEvent.pointerLeave(document.documentElement);
  expect(place()).toBeNull();
});

describe('the Paste command', () => {
  const at = { x: 30, y: 40 };
  const said = () => mockSnack.mock.calls.map(([text]) => text);
  beforeEach(() => {
    mockSnack.mockClear();
    onPaste.mockClear();
    onPaste.mockImplementation(() => true);
  });

  describe('on the desktop', () => {
    /** What the host's web view does: a `paste` event where the focus is, or none */
    let pastes: (() => unknown) | null;
    beforeEach(() => {
      pastes = () => paste();
      window.pasteClipboard = jest.fn(() => {
        if (pastes) setTimeout(pastes);
        return Promise.resolve({ success: true });
      });
    });
    afterEach(() => {
      delete window.pasteClipboard;
      jest.useRealTimers();
    });

    it('pastes on the sheet at its place, from a field too, and leaves the sheet the keys', async () => {
      const field = screen.getByLabelText('Text');
      click(field);
      const taken = jest.fn();
      canvas().addEventListener('node-canvas-keys-taken', taken);
      await act(() => pasteOnSheet(at));
      expect(onPaste.mock.calls).toEqual([[{ files: [] }, at]]);
      expect(field).not.toHaveFocus();
      expect(taken).toHaveBeenCalledTimes(1);
      expect(said()).toEqual([]);
      // The next one is the user's own again
      click(field);
      expect(paste()).toBe(false);
    });

    it('WebKit is told that the page takes it', async () => {
      let takes = false;
      pastes = () => {
        fireEvent.pointerDown(canvas());
        takes = takesBefore();
        paste();
        fireEvent.pointerUp(canvas());
      };
      await act(() => pasteOnSheet(null));
      expect(takes).toBe(true);
      expect(onPaste).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the sheet can’t use it', () => (onPaste.mockImplementation(() => false), undefined)],
      [
        'what the host has of it is nothing',
        () => (onPaste.mockImplementation(() => Promise.resolve(false)), undefined),
      ],
      [
        'the host can’t',
        () => void (window.pasteClipboard = () => Promise.resolve({ success: false })),
      ],
    ])('says that there is nothing when %s', async (_, set) => {
      set();
      await act(() => pasteOnSheet(at));
      expect(said()).toEqual(['Nothing on the clipboard can be pasted here']);
      // Nothing waits for an event any more
      onPaste.mockImplementation(() => true);
      expect(paste()).toBe(true);
      expect(onPaste.mock.calls).toEqual([[expect.anything(), null]]);
    });

    it('is off once a paste found nothing, not when the host couldn’t paste', async () => {
      window.bineye = {};
      window.clipboardKind = () => new Promise(() => undefined);
      const { result } = renderHook(() => useClipboardKind());
      act(() => window.bineye.clipboard?.('text'));
      delete window.clipboardKind;
      const { pasteClipboard } = window;
      window.pasteClipboard = () => Promise.resolve({ success: false });
      await act(() => pasteOnSheet(at));
      expect(result.current).toBe('text');
      window.pasteClipboard = pasteClipboard;
      await act(() => pasteOnSheet(at));
      expect(result.current).toBe('text');
      onPaste.mockImplementation(() => false);
      await act(() => pasteOnSheet(at));
      expect(result.current).toBe('none');
    });

    it('a paste that comes late is still one, and nothing is said before it', async () => {
      jest.useFakeTimers();
      pastes = null;
      const pressed = pasteOnSheet(at);
      await act(() => jest.advanceTimersByTimeAsync(5000));
      // Another press meanwhile is not another paste
      await act(() => pasteOnSheet(null));
      expect(window.pasteClipboard).toHaveBeenCalledTimes(1);
      expect(paste()).toBe(true);
      expect(onPaste.mock.calls).toEqual([[expect.anything(), at]]);
      await act(() => pressed);
      expect(said()).toEqual([]);
    });

    it('waits for no event for ever, and says nothing of one that may still come', async () => {
      jest.useFakeTimers();
      pastes = null;
      const pressed = pasteOnSheet(at);
      await act(() => jest.advanceTimersByTimeAsync(20_000));
      await act(() => pressed);
      expect(said()).toEqual([]);
      expect(paste()).toBe(true);
      expect(onPaste.mock.calls).toEqual([[expect.anything(), null]]);
      await act(() => (void pasteOnSheet(at), Promise.resolve()));
      expect(window.pasteClipboard).toHaveBeenCalledTimes(2);
      paste();
    });

    it('the user’s own paste in a field is the field’s while it waits', async () => {
      pastes = null;
      const pressed = pasteOnSheet(at);
      click(screen.getByLabelText('Text'));
      expect(takesBefore()).toBe(false);
      expect(paste()).toBe(false);
      act(() => (document.activeElement as HTMLElement).blur());
      expect(paste()).toBe(true);
      expect(onPaste.mock.calls).toEqual([[expect.anything(), at]]);
      await act(() => pressed);
    });

    it('is nobody’s once another sheet is shown', async () => {
      pastes = null;
      const pressed = pasteOnSheet(at);
      sheet++;
      fireEvent.paste(document.body, { clipboardData: { files: [] } });
      await act(() => pressed);
      expect(onPaste).not.toHaveBeenCalled();
      expect(said()).toEqual([]);
    });
  });

  describe('in a browser', () => {
    let read: jest.Mock;
    const kept = Object.getOwnPropertyDescriptor(globalThis, 'DataTransfer');
    const item = (content: Record<string, string>) => ({
      types: Object.keys(content),
      getType: (type: string) =>
        Promise.resolve({ text: () => Promise.resolve(content[type]), type }),
    });
    beforeEach(() => {
      read = jest.fn();
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read } });
      // jsdom has none
      globalThis.DataTransfer = class {
        texts: Record<string, string> = {};
        files: File[] = [];
        items = { add: (file: File) => this.files.push(file) };
        setData(type: string, text: string) {
          this.texts[type] = text;
        }
      } as unknown as typeof DataTransfer;
    });
    afterEach(() => {
      if (kept) Object.defineProperty(globalThis, 'DataTransfer', kept);
      else delete (globalThis as { DataTransfer?: unknown }).DataTransfer;
      mockVSCode = false;
      delete (document as Partial<Document>).execCommand;
    });

    it('gives the sheet what the browser gives of the clipboard', async () => {
      read.mockResolvedValue([
        item({ 'text/plain': 'a', 'text/html': '<b>a</b>', 'image/png': '' }),
      ]);
      await act(() => pasteOnSheet(at));
      const [[data, place]] = onPaste.mock.calls as unknown as [
        [{ texts: object; files: File[] }, unknown],
      ];
      expect(data.texts).toEqual({ 'text/plain': 'a', 'text/html': '<b>a</b>' });
      expect(data.files.map(({ name, type }) => [name, type])).toEqual([
        ['image.png', 'image/png'],
      ]);
      expect(place).toBe(at);
      expect(said()).toEqual([]);
    });

    it('says which keys paste when the user refuses it, and when files may be there', async () => {
      read.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'));
      await act(() => pasteOnSheet(at));
      expect(onPaste).not.toHaveBeenCalled();
      read.mockResolvedValue([item({})]);
      onPaste.mockImplementation(() => false);
      await act(() => pasteOnSheet(at));
      expect(said()).toEqual([
        'Press Ctrl+V to paste',
        'Nothing to paste. If you copied files, press Ctrl+V',
      ]);
    });

    it('one press waits for the user’s answer, the others do nothing', async () => {
      let allow: (items: object[]) => void = () => undefined;
      read.mockImplementation(() => new Promise(resolve => (allow = resolve)));
      const pressed = [pasteOnSheet(at), pasteOnSheet(at), pasteOnSheet(at)];
      allow([item({ 'text/plain': 'a' })]);
      await act(() => Promise.all(pressed));
      expect(read).toHaveBeenCalledTimes(1);
      expect(onPaste).toHaveBeenCalledTimes(1);
      const next = pasteOnSheet(at);
      expect(read).toHaveBeenCalledTimes(2);
      allow([]);
      await act(() => next);
    });

    it.each([
      ['another sheet is shown', () => void sheet++, () => Promise.resolve([item({})])],
      ['another tool is, and it’s refused', () => cleanup(), () => Promise.reject(new Error())],
    ])('pastes and says nothing when meanwhile %s', async (_, leave, answer) => {
      onPaste.mockImplementation(() => false);
      read.mockImplementation(answer);
      const pressed = pasteOnSheet(at);
      leave();
      await act(() => pressed);
      expect(onPaste).not.toHaveBeenCalled();
      expect(said()).toEqual([]);
    });

    it('in VS Code its own command pastes, and the clipboard is read where that does nothing', async () => {
      mockVSCode = true;
      const command = jest.fn(() => paste());
      document.execCommand = command;
      await act(() => pasteOnSheet(at));
      expect(command).toHaveBeenCalledWith('paste');
      expect(onPaste).toHaveBeenCalledTimes(1);
      expect(said()).toEqual([]);
      onPaste.mockImplementation(() => false);
      command.mockImplementation(() => (paste(), true));
      await act(() => pasteOnSheet(at));
      expect(said()).toEqual(['Nothing on the clipboard can be pasted here']);
      expect(read).not.toHaveBeenCalled();
      mockSnack.mockClear();
      onPaste.mockImplementation(() => true);
      read.mockResolvedValue([item({ 'text/plain': 'a' })]);
      for (const does of [false, true]) {
        command.mockImplementation(() => does);
        await act(() => pasteOnSheet(at));
      }
      expect(read).toHaveBeenCalledTimes(2);
      expect(said()).toEqual([]);
    });

    it('in VS Code a caret left in a field doesn’t get the paste', async () => {
      mockVSCode = true;
      const field = screen.getByLabelText('Text');
      click(field);
      document.getSelection()?.collapse(field);
      // A browser keeps the caret in a field that lost the focus, jsdom doesn't
      const forgotten = jest.spyOn(Selection.prototype, 'removeAllRanges');
      document.execCommand = () => {
        expect(forgotten).toHaveBeenCalled();
        const caret = document.getSelection()?.anchorNode;
        return fireEvent.paste(caret ?? document.body, { clipboardData: { files: [] } });
      };
      await act(() => pasteOnSheet(at));
      forgotten.mockRestore();
      expect(onPaste.mock.calls).toEqual([[expect.anything(), at]]);
      expect(read).not.toHaveBeenCalled();
    });
  });

  it('with no sheet shown does nothing', async () => {
    cleanup();
    await pasteOnSheet(at);
    expect(onPaste).not.toHaveBeenCalled();
    expect(said()).toEqual([]);
  });
});
