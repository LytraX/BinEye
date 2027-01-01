/** The row both tools share: its buttons, its two menus, and what it says of the document */
import '@i18n';
import { useState, type ComponentProps } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { LuUndo2 } from 'react-icons/lu';
import { addOwnerWindow } from '@ui/owner-window';
import { useUncommitted } from '@ui/controls/uncommitted';
import { FileToolbar } from './file-toolbar';

const mockReveal = jest.fn<Promise<void>, [unknown, { path: string }]>();
const mockHost = jest.fn<boolean, []>();
jest.mock('@shared/tools/bitsmixer/client/desktop', () => ({
  hasDesktopHost: () => mockHost(),
  revealFile: (win: unknown, req: { path: string }) => mockReveal(win, req),
}));
const mockCopied = jest.fn<Promise<'copied'>, [string]>(() => Promise.resolve('copied'));
jest.mock('@ui/clipboard', () => ({
  ...jest.requireActual<object>('@ui/clipboard'),
  writeTextClipboard: (text: string) => mockCopied(text),
}));

jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  isCppBackend: true,
}));

type Props = ComponentProps<typeof FileToolbar>;
const run = {
  new: jest.fn(),
  kind: jest.fn(),
  open: jest.fn(),
  save: jest.fn(),
  saveAs: jest.fn(),
  close: jest.fn(),
};
const step = { label: 'Undo', hint: 'Undo', icon: <LuUndo2 />, onClick: () => undefined };
const props: Props = {
  newFile: { onClick: run.new },
  open: { onClick: run.open },
  save: { onClick: run.save },
  saveAs: { onClick: run.saveAs, data: { 'data-x': 'saveAs' } },
  undo: step,
  redo: { ...step, label: 'Redo', hint: 'Redo' },
  close: { onClick: run.close },
  name: 'a.bineye',
  dirty: false,
  nameHint: 'C:\\a.bineye',
};
const button = (name: string) => screen.getByRole('button', { name });
const SAVE_MENU = 'More ways to save';
/** A press as the keyboard makes it: the key, then the click the browser adds */
const byKey = (element: HTMLElement) => {
  act(() => element.focus());
  fireEvent.keyDown(element, { key: 'Enter' });
  fireEvent.click(element);
};

beforeEach(() => Object.values(run).forEach(fn => fn.mockClear()));

it('each button does its own', () => {
  render(<FileToolbar {...props} />);
  for (const name of ['New', 'Open', 'Save', 'Close']) fireEvent.click(button(name));
  expect([run.new, run.open, run.save, run.close].map(fn => fn.mock.calls.length)).toEqual([
    1, 1, 1, 1,
  ]);
  expect(run.saveAs).not.toHaveBeenCalled();
});

it('New has an arrow only for a tool with several kinds', () => {
  const { rerender } = render(<FileToolbar {...props} />);
  expect(screen.queryByRole('button', { name: 'New document of a kind' })).toBeNull();
  const kinds = ['Numbers', 'Calculator'].map(label => ({
    key: label,
    label,
    onClick: () => run.kind(label),
  }));
  rerender(<FileToolbar {...props} newFile={{ onClick: run.new, kinds }} />);
  fireEvent.click(button('New document of a kind'));
  expect(screen.getAllByRole('menuitem').map(e => e.textContent)).toEqual([
    'Numbers',
    'Calculator',
  ]);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Calculator' }));
  expect(run.kind.mock.calls).toEqual([['Calculator']]);
  expect(run.new).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('Save As is in Save’s menu, also when Save has nothing to do', () => {
  render(<FileToolbar {...props} save={{ onClick: run.save, disabled: true }} />);
  expect(button('Save')).toBeDisabled();
  const arrow = button(SAVE_MENU);
  expect(arrow).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(arrow);
  expect(arrow).toHaveAttribute('aria-expanded', 'true');
  const item = screen.getByRole('menuitem', { name: 'Save As' });
  expect(item).toHaveAttribute('data-x', 'saveAs');
  fireEvent.click(item);
  expect(run.saveAs).toHaveBeenCalledTimes(1);
});

it('an arrow with nothing to offer is off, and its open menu goes', () => {
  const { rerender } = render(<FileToolbar {...props} />);
  fireEvent.click(button(SAVE_MENU));
  expect(screen.getByRole('menu')).toBeInTheDocument();
  rerender(<FileToolbar {...props} saveAs={{ onClick: run.saveAs, disabled: true }} />);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(button(SAVE_MENU)).toBeDisabled();
  expect(button('Save')).toBeEnabled();
});

it('by the keyboard: the first item has the focus, Escape gives it back to the arrow', async () => {
  render(<FileToolbar {...props} />);
  byKey(button(SAVE_MENU));
  const item = screen.getByRole('menuitem', { name: 'Save As' });
  expect(item).toHaveFocus();
  fireEvent.keyDown(item, { key: 'Escape' });
  expect(screen.queryByRole('menu')).toBeNull();
  await act(() => new Promise(resolve => requestAnimationFrame(() => resolve(undefined))));
  expect(button(SAVE_MENU)).toHaveFocus();
  byKey(button(SAVE_MENU));
  fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Save As' }), { key: 'Enter' });
  expect(run.saveAs).toHaveBeenCalledTimes(1);
});

it('says that there are unsaved changes, and keeps the name as it is', () => {
  const { rerender, container } = render(<FileToolbar {...props} nameData={{ 'data-n': '' }} />);
  const name = () => container.querySelector('[data-n]');
  expect(screen.queryByRole('img', { name: 'Unsaved changes' })).toBeNull();
  expect(name()).toHaveTextContent(/^a\.bineye$/);
  rerender(<FileToolbar {...props} nameData={{ 'data-n': '' }} dirty />);
  expect(screen.getByRole('img', { name: 'Unsaved changes' })).toBeInTheDocument();
  expect(name()).toHaveTextContent(/^a\.bineye$/);
});

it('the popover of the name has what the document says there, also without a file', async () => {
  const about = jest.fn().mockResolvedValue(null);
  const name = () => button('a.bineye');
  const press = () =>
    act(() => {
      fireEvent.click(name(), { detail: 1 });
      return Promise.resolve();
    });
  render(<FileToolbar {...props} path={null} nameAbout={about} />);
  await press();
  expect(screen.queryByRole('dialog')).toBeNull();
  about.mockResolvedValue(<p>More</p>);
  await press();
  expect(screen.getByRole('dialog')).toHaveTextContent(/^a\.bineyeMore$/);
  await press();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('the popover of a file is there with the click, before the document has said its part', async () => {
  const more = Promise.resolve(<p>More</p>);
  render(<FileToolbar {...props} path="C:\\docs\\a.bineye" nameAbout={() => more} />);
  fireEvent.click(button('a.bineye'), { detail: 1 });
  expect(screen.getByRole('dialog')).not.toHaveTextContent('More');
  await act(() => more);
  expect(screen.getByRole('dialog')).toHaveTextContent('More');
});

describe('the menu of the name', () => {
  const path = 'C:\\docs\\a.bineye';
  const items = () => screen.getAllByRole('menuitem').map(e => e.textContent);
  const open = () => fireEvent.contextMenu(button('a.bineye'), { clientX: 5, clientY: 5 });
  const choose = async (name: string) => {
    open();
    await act(async () => {
      fireEvent.click(screen.getByRole('menuitem', { name }));
      await Promise.resolve();
    });
  };

  it('shows the file in its folder, and copies its name or its path', async () => {
    mockHost.mockReturnValue(true);
    mockReveal.mockResolvedValue(undefined);
    render(<FileToolbar {...props} path={path} />);
    open();
    expect(items()).toEqual(['Show in folder', 'Copy file name', 'Copy full path']);
    await choose('Show in folder');
    expect(mockReveal.mock.calls.map(([, req]) => req)).toEqual([{ path }]);
    await choose('Copy file name');
    await choose('Copy full path');
    expect(mockCopied.mock.calls).toEqual([['a.bineye'], [path]]);
    expect(button('a.bineye')).toHaveAttribute('data-copy-complete');
  });

  it('has the name alone where there is no path, and no folder without the desktop', () => {
    mockHost.mockReturnValue(true);
    const { rerender } = render(<FileToolbar {...props} />);
    open();
    expect(items()).toEqual(['Copy file name']);
    mockHost.mockReturnValue(false);
    rerender(<FileToolbar {...props} path={path} />);
    expect(items()).toEqual(['Copy file name', 'Copy full path']);
  });

  it('opens by the keyboard too, and not by a plain click', () => {
    render(<FileToolbar {...props} />);
    fireEvent.click(button('a.bineye'), { detail: 1 });
    expect(screen.queryByRole('menu')).toBeNull();
    act(() => button('a.bineye').focus());
    fireEvent.keyDown(button('a.bineye'), { key: 'Enter' });
    expect(screen.getByRole('menuitem', { name: 'Copy file name' })).toHaveFocus();
  });
});

describe('where the document is', () => {
  const path = 'C:\\docs\\a.bineye';
  const popover = () => screen.queryByRole('dialog', { name: 'File details' });

  beforeEach(() => {
    mockReveal.mockReset().mockResolvedValue(undefined);
    mockCopied.mockClear();
    mockHost.mockReturnValue(true);
  });

  it('a click on the name shows its path, to copy or to open its folder', async () => {
    render(<FileToolbar {...props} path={path} />);
    fireEvent.click(button('a.bineye'), { detail: 1 });
    expect(popover()).toHaveTextContent(path);
    expect(screen.queryByRole('menu', { name: 'File details' })).toBeNull();
    await act(async () => {
      fireEvent.click(button('Copy path'));
      await Promise.resolve();
    });
    expect(mockCopied.mock.calls).toEqual([[path]]);
    await act(async () => {
      fireEvent.click(button('Show in folder'));
      await Promise.resolve();
    });
    expect(mockReveal.mock.calls.map(([, req]) => req)).toEqual([{ path }]);
  });

  it('Enter does the same, and a right-click puts the menu in its place', () => {
    render(<FileToolbar {...props} path={path} />);
    fireEvent.keyDown(button('a.bineye'), { key: 'Enter' });
    expect(popover()).not.toBeNull();
    fireEvent.contextMenu(button('a.bineye'), { clientX: 5, clientY: 5 });
    expect(popover()).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Copy file name' })).toBeInTheDocument();
  });

  it('has no folder to show without the desktop', () => {
    mockHost.mockReturnValue(false);
    render(<FileToolbar {...props} path={path} />);
    fireEvent.click(button('a.bineye'), { detail: 1 });
    expect(button('Copy path')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show in folder' })).toBeNull();
  });
});

it('Close has its own state', () => {
  render(<FileToolbar {...props} close={{ onClick: run.close, disabled: true }} />);
  expect(button('Close')).toBeDisabled();
  expect(within(button('Close')).queryByText('Close')).toBeNull();
});

describe('Save’s key', () => {
  const press = (target: Element = document.body, more = {}) =>
    fireEvent.keyDown(target, { key: 's', code: 'KeyS', ctrlKey: true, ...more });
  const later = () => act(() => new Promise(resolve => setTimeout(resolve)));

  it('saves once while it’s held, and only where Save is enabled', async () => {
    const { rerender, unmount } = render(<FileToolbar {...props} />);
    // Taken from the browser, which would save the page
    expect(press()).toBe(false);
    press(document.body, { repeat: true });
    await later();
    expect(run.save).toHaveBeenCalledTimes(1);

    rerender(<FileToolbar {...props} save={{ onClick: run.save, disabled: true }} />);
    expect(press()).toBe(false);
    await later();
    expect(run.save).toHaveBeenCalledTimes(1);
    unmount();
    expect(press()).toBe(true);
  });

  it('saves from an editor that keeps its keys, and leaves the focus there', async () => {
    render(
      <>
        <FileToolbar {...props} />
        <textarea aria-label="Text" onKeyDown={e => e.stopPropagation()} />
      </>
    );
    const field = screen.getByRole('textbox', { name: 'Text' });
    act(() => field.focus());
    press(field);
    await later();
    expect(run.save).toHaveBeenCalledTimes(1);
    expect(field).toHaveFocus();
  });

  it('works on the desktop in another window of the tool’s own, not in another tool’s', async () => {
    const other = document.body.appendChild(document.createElement('iframe'));
    const win = other.contentWindow as Window;
    const gone = addOwnerWindow(win);
    const { rerender } = render(<FileToolbar {...props} />);
    // Taken from the browser there too
    expect(press(win.document.body)).toBe(false);
    await later();
    expect(run.save).not.toHaveBeenCalled();
    rerender(
      <FileToolbar {...props} save={{ onClick: run.save, isItsWindow: own => own === win }} />
    );
    press(win.document.body);
    await later();
    expect(run.save).toHaveBeenCalledTimes(1);
    gone();
    other.remove();
  });

  it('doesn’t save under a dialog', async () => {
    render(
      <>
        <FileToolbar {...props} />
        <div role="dialog" aria-modal="true" />
      </>
    );
    expect(press()).toBe(false);
    await later();
    expect(run.save).not.toHaveBeenCalled();
  });

  it.each([
    ['takes when it’s left', false],
    ['drops when it’s left', true],
  ])('saves what is typed first, in a field that it %s', async (_, drops) => {
    const saved = jest.fn();
    function Typed() {
      const [value, setValue] = useState('');
      const [draft, setDraft] = useState<string | null>(null);
      const commit = () => {
        setValue(draft ?? value);
        setDraft(null);
      };
      useUncommitted(draft !== null, drops ? commit : undefined);
      return (
        <>
          <FileToolbar {...props} save={{ onClick: () => saved(value), disabled: !value }} />
          <input
            aria-label="Typed"
            value={draft ?? value}
            onChange={e => setDraft(e.target.value)}
            onBlur={drops ? () => setDraft(null) : commit}
          />
        </>
      );
    }
    render(<Typed />);
    const field = screen.getByRole('textbox', { name: 'Typed' });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: '255' } });
    press(field);
    await later();
    expect(saved.mock.calls).toEqual([['255']]);
    expect(field).toHaveFocus();
  });
});

describe('Close of the Mac app’s menu', () => {
  const later = () => act(() => new Promise<void>(done => setTimeout(done)));
  const choose = async () => {
    act(() => void window.dispatchEvent(new CustomEvent('bineye-menu', { detail: 'close' })));
    await later();
  };

  it('is the close button, off when that is', async () => {
    const { rerender } = render(<FileToolbar {...props} />);
    await choose();
    expect(run.close).toHaveBeenCalledTimes(1);
    rerender(<FileToolbar {...props} close={{ onClick: run.close, disabled: true }} />);
    await choose();
    expect(run.close).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['takes when it’s left', false],
    ['drops when it’s left', true],
  ])('closes with what is typed in a field that it %s', async (_, drops) => {
    const closed = jest.fn();
    function Typed() {
      const [value, setValue] = useState('');
      const [draft, setDraft] = useState<string | null>(null);
      const commit = () => {
        setValue(draft ?? value);
        setDraft(null);
      };
      useUncommitted(draft !== null, drops ? commit : undefined);
      return (
        <>
          <FileToolbar {...props} close={{ onClick: () => closed(value) }} />
          <input
            aria-label="Typed"
            value={draft ?? value}
            onChange={e => setDraft(e.target.value)}
            onBlur={drops ? () => setDraft(null) : commit}
          />
        </>
      );
    }
    render(<Typed />);
    const field = screen.getByRole('textbox', { name: 'Typed' });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: '255' } });
    await choose();
    expect(closed.mock.calls).toEqual([['255']]);
  });
});
