/**
 * The strip's tab buttons: a tab not pinned has its pin and its close button; a pinned one a pin
 * in place of its close button, that unpins, and it still closes by a middle click. A tab's
 * description is in its name.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import { ContextMenu } from '@ui/menu';
import { TabStrip, type TabMenuAnchor, type TabStripItem } from './tab-strip';

// The strip's overlay scrollbar watches sizes; the test page has no layout to watch
beforeAll(() => {
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

const tabs: TabStripItem[] = [
  { id: 'a', title: 'Text', description: 'Gunzip', pinned: true },
  { id: 'b', title: 'Text', description: 'Base64 decode', temporary: true },
];

function ContextTabs() {
  const [active, setActive] = useState('a');
  const [at, setAt] = useState<TabMenuAnchor | null>(null);
  return (
    <>
      <TabStrip
        label="Monitors"
        tabs={tabs}
        activeId={active}
        onActivate={setActive}
        onMenu={(_id, position) => setAt(position)}
      />
      {at && (
        <ContextMenu
          open
          anchorEl={'x' in at ? { getBoundingClientRect: () => new DOMRect(at.x, at.y) } : at}
          onClose={() => setAt(null)}
        >
          <ContextMenu.Item label={'x' in at ? `Pointer at ${at.x}` : 'At tab'} />
        </ContextMenu>
      )}
    </>
  );
}

it('activates a tab on a click after its context menu is opened', async () => {
  render(<ContextTabs />);
  const tab = screen.getByRole('tab', { name: /Base64 decode/ });
  fireEvent.contextMenu(tab, { clientX: 20 });
  expect(screen.getByText('Pointer at 20')).toBeInTheDocument();
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  fireEvent.click(tab);
  expect(tab).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('repositions an open tab context menu on a second right-click', () => {
  render(<ContextTabs />);
  const tab = screen.getByRole('tab', { name: /Base64 decode/ });
  fireEvent.contextMenu(tab, { clientX: 20 });
  expect(screen.getByText('Pointer at 20')).toBeInTheDocument();
  fireEvent.contextMenu(tab, { clientX: 50 });
  expect(screen.getByText('Pointer at 50')).toBeInTheDocument();
  expect(tab).toHaveAttribute('aria-selected', 'false');
});

function setup() {
  const calls = {
    pin: jest.fn(),
    unpin: jest.fn(),
    close: jest.fn(),
    activate: jest.fn(),
    menu: jest.fn(),
  };
  const { container } = render(
    <TabStrip
      tabs={tabs}
      activeId="b"
      onActivate={calls.activate}
      onClose={calls.close}
      onPin={calls.pin}
      onUnpin={calls.unpin}
      onMenu={calls.menu}
      label="Monitors"
      temporaryLabel="temporary"
      closeLabel="Close tab"
      pinLabel="Pin tab"
      unpinLabel="Unpin tab"
    />
  );
  const tab = (id: string) => container.querySelector(`[data-tab-id="${id}"]`) as HTMLElement;
  return { calls, tab };
}

it('gives a pinned tab a pin that unpins, in place of its close button', () => {
  const { calls, tab } = setup();
  expect(tab('a').querySelector('[data-tab-close]')).toBeNull();
  expect(tab('a').querySelector('[data-tab-pin]')).toBeNull();
  fireEvent.click(tab('a').querySelector('[data-tab-unpin]') as HTMLElement);
  expect(calls.unpin).toHaveBeenCalledWith('a');
  expect(calls.activate).not.toHaveBeenCalled();
  // Closed by a middle click
  fireEvent.mouseDown(tab('a'), { button: 1 });
  fireEvent.mouseUp(tab('a'), { button: 1 });
  expect(calls.close).toHaveBeenCalledWith('a');
});

it('closes by the middle button only the tab it went down and up on', () => {
  const onClose = jest.fn();
  render(<TabStrip label="T" tabs={tabs} activeId="a" onActivate={jest.fn()} onClose={onClose} />);
  const [a, b] = screen.getAllByRole('tab');
  fireEvent.mouseDown(a, { button: 1 });
  fireEvent.mouseUp(b, { button: 1 });
  expect(onClose).not.toHaveBeenCalled();
  const [close] = b.querySelectorAll('[data-tab-close]');
  fireEvent.mouseDown(close, { button: 1 });
  fireEvent.mouseUp(close, { button: 1 });
  expect(onClose.mock.calls).toEqual([['b']]);
});

it('gives a tab not pinned its pin and its close button', () => {
  const { calls, tab } = setup();
  expect(tab('b').querySelector('[data-tab-unpin]')).toBeNull();
  fireEvent.click(tab('b').querySelector('[data-tab-pin]') as HTMLElement);
  expect(calls.pin).toHaveBeenCalledWith('b');
  fireEvent.click(tab('b').querySelector('[data-tab-close]') as HTMLElement);
  expect(calls.close).toHaveBeenCalledWith('b');
  expect(calls.activate).not.toHaveBeenCalled();
});

it('names a tab with its description, and shows the description after the title', () => {
  const { tab } = setup();
  expect(screen.getByRole('tab', { name: 'Text, Gunzip' })).toBe(tab('a'));
  expect(screen.getByRole('tab', { name: 'Text, Base64 decode, temporary' })).toBe(tab('b'));
  expect(tab('b').querySelector('[data-tab-description]')?.textContent).toBe('Base64 decode');
});

it('moves focus independently of selection and handles activation, closing and both menu keys', () => {
  const { calls, tab } = setup();
  const a = tab('a');
  const b = tab('b');
  const key = (name: string, shiftKey = false) =>
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: name, shiftKey });

  expect(b).toHaveAttribute('tabindex', '0');
  act(() => b.focus());
  key('ArrowLeft');
  expect(a).toHaveFocus();
  key('ArrowLeft');
  expect(a).toHaveFocus();
  expect(b).toHaveAttribute('aria-selected', 'true');
  expect(calls.activate).not.toHaveBeenCalled();
  key('Enter');
  expect(calls.activate).toHaveBeenLastCalledWith('a');
  key('ArrowRight');
  expect(b).toHaveFocus();
  key('ArrowRight');
  expect(b).toHaveFocus();
  key('Home');
  expect(a).toHaveFocus();
  key('Delete');
  expect(calls.close).toHaveBeenCalledWith('a');
  key('End');
  expect(b).toHaveFocus();
  key(' ');
  expect(calls.activate).toHaveBeenLastCalledWith('b');
  key('F10', true);
  key('ContextMenu');
  fireEvent.contextMenu(a, { clientX: 20, clientY: 40 });
  expect(calls.menu.mock.calls).toEqual([
    ['b', b],
    ['b', b],
    ['a', { x: 20, y: 40 }],
  ]);
});

it('pins a temporary tab by double-click', () => {
  const { calls, tab } = setup();
  fireEvent.doubleClick(tab('b'));
  expect(calls.pin).toHaveBeenCalledWith('b');
});

it('brings focus to the next active tab after close', () => {
  const props = { label: 'Sheets', onActivate: jest.fn(), onClose: jest.fn() };
  const { rerender } = render(<TabStrip {...props} tabs={tabs} activeId="b" />);
  const current = screen.getByRole('tab', { name: 'Text, Base64 decode' });
  act(() => current.focus());
  fireEvent.keyDown(current, { key: 'Delete' });
  expect(props.onClose).toHaveBeenCalledWith('b');
  rerender(<TabStrip {...props} tabs={tabs.slice(0, 1)} activeId="a" />);
  expect(screen.getByRole('tab', { name: 'Text, Gunzip' })).toHaveFocus();
});

it('leaves focus alone if a tab is removed after a cancelled close request', () => {
  const props = {
    label: 'Sheets',
    onActivate: jest.fn(),
    onClose: jest.fn(),
    confirmClose: jest.fn(),
  };
  const { rerender } = render(<TabStrip {...props} tabs={tabs} activeId="b" />);
  const current = screen.getByRole('tab', { name: 'Text, Base64 decode' });
  act(() => current.focus());
  fireEvent.keyDown(current, { key: 'Delete' });
  expect(props.confirmClose).toHaveBeenCalledWith('b', expect.any(Function));
  expect(props.onClose).not.toHaveBeenCalled();
  act(() => current.blur());
  rerender(<TabStrip {...props} tabs={tabs.slice(0, 1)} activeId="a" />);
  expect(document.body).toHaveFocus();
});

it('supports colors, status, slots, data attributes, add and rename', () => {
  const onRename = jest.fn((_id: string, title: string) =>
    title === 'Taken' ? 'Another sheet has that name.' : null
  );
  const onAdd = jest.fn();
  const onClose = jest.fn();
  const { container } = render(
    <TabStrip
      tabs={[
        {
          id: 'a',
          title: 'Number',
          color: 'orange',
          icon: <span>Icon</span>,
          note: 'Ready',
          status: <span>Status</span>,
          data: { 'data-sheet-tab': 'a' },
          closeData: { 'data-sheet-tab-close': 'a' },
        },
      ]}
      activeId="a"
      onActivate={jest.fn()}
      onRename={onRename}
      emptyTitleError="Give the sheet a name."
      onClose={onClose}
      closeLabel="Close sheet"
      label="Sheets"
      controls="sheet-body"
      data={{ 'data-sheets': '' }}
      lead={<span>Breadcrumb</span>}
      trail={<span>Actions</span>}
      add={{ label: 'Add sheet', onClick: onAdd, data: { 'data-sheet-tab-add': '' } }}
    />
  );
  const tab = screen.getByRole('tab', { name: 'Number' });
  expect(tab).toHaveAttribute('data-sheet-tab', 'a');
  expect(tab).toHaveAttribute('aria-controls', 'sheet-body');
  expect(tab.style.getPropertyValue('--tab-accent')).toBe('orange');
  expect(tab.querySelector('[data-tab-status]')).toHaveTextContent('Status');
  expect(tab).toHaveTextContent('IconNumberReady');
  expect(container.querySelector('[data-sheets]')).toHaveTextContent('Breadcrumb');
  expect(container.querySelector('[data-sheets]')).toHaveTextContent('Actions');
  const add = screen.getByRole('button', { name: 'Add sheet' });
  expect(add).toHaveAttribute('data-sheet-tab-add');
  fireEvent.click(add);
  expect(onAdd).toHaveBeenCalledTimes(1);
  const close = screen.getByRole('button', { name: 'Close sheet' });
  expect(close).toHaveAttribute('data-sheet-tab-close', 'a');
  fireEvent.click(close);
  expect(onClose).toHaveBeenCalledWith('a');

  fireEvent.doubleClick(tab);
  const edit = useEditPopperStore.getState();
  expect(edit).toMatchObject({ open: true, anchorEl: tab, value: 'Number', takesOnLeave: true });
  expect(edit.onConfirm?.('  ')).toEqual({ valid: false, error: 'Give the sheet a name.' });
  edit.onConfirm?.(' Number ');
  expect(onRename).not.toHaveBeenCalled();
  expect(edit.onConfirm?.('Taken')).toEqual({
    valid: false,
    error: 'Another sheet has that name.',
  });
  expect(edit.onConfirm?.(' Number 2 ')).toBeUndefined();
  expect(onRename).toHaveBeenCalledWith('a', 'Number 2');
  act(() => edit.onClose?.());
});

it('omits optional controls and ignores close and menu gestures when unavailable', () => {
  const onClose = jest.fn();
  const props = {
    tabs: [{ id: 'a', title: 'Only tab' }],
    activeId: 'a',
    onActivate: jest.fn(),
    onClose,
    closable: false,
    label: 'Sheets',
  };
  const { container, rerender } = render(<TabStrip {...props} />);
  const tab = screen.getByRole('tab');
  expect(tab.textContent).toBe('Only tab');
  expect(tab.style.getPropertyValue('--tab-accent')).toBe('');
  expect(tab).not.toHaveAttribute('aria-controls');
  expect(container.querySelector('[data-tab-status], [data-tab-description]')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(fireEvent.keyDown(tab, { key: 'Delete' })).toBe(true);
  expect(fireEvent.keyDown(tab, { key: 'F10', shiftKey: true })).toBe(true);
  expect(fireEvent.contextMenu(tab)).toBe(true);
  fireEvent.mouseDown(tab, { button: 1 });
  fireEvent.mouseUp(tab, { button: 1 });
  fireEvent.doubleClick(tab);
  expect(onClose).not.toHaveBeenCalled();
  expect(useEditPopperStore.getState().open).toBe(false);
  rerender(<TabStrip {...props} closable onClose={undefined} />);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<TabStrip {...props} shown={false} />);
  expect(screen.queryByRole('tablist')).toBeNull();
});

it('shows a tab’s hover text only while its title is cut, never over its buttons', async () => {
  const { tab } = setup();
  const b = tab('b');
  fireEvent.mouseEnter(b);
  await act(async () => new Promise(r => setTimeout(r, 200)));
  expect(screen.queryByRole('tooltip')).toBeNull();
  fireEvent.mouseLeave(b);
  // The title is wider than its room now
  const title = b.querySelector('[data-tab-text]') as HTMLElement;
  Object.defineProperty(title, 'scrollWidth', { configurable: true, value: 300 });
  Object.defineProperty(title, 'clientWidth', { configurable: true, value: 120 });
  fireEvent.mouseEnter(b);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Text · Base64 decode');
  // On the close button its own hover text is the one shown
  fireEvent.mouseOver(b.querySelector('[data-tab-close]') as HTMLElement);
  await waitFor(() => expect(screen.queryByText('Text · Base64 decode')).toBeNull());
});

describe('in a strip that gets narrower', () => {
  const WIDTH = 100;
  let room: number;
  let resized: () => void;

  /** Four tabs of a hundred pixels in `room`, laid out as a page would */
  function strip() {
    let made = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id }));
    const draw = (activeId: string) => (
      <TabStrip label="Monitors" tabs={made} activeId={activeId} onActivate={jest.fn()} />
    );
    const { rerender } = render(draw('a'));
    const list = screen.getByRole('tablist');
    let left = 0;
    Object.defineProperties(list, {
      clientWidth: { get: () => room },
      scrollWidth: { get: () => Math.max(room, made.length * WIDTH) },
      scrollLeft: { get: () => left, set: (to: number) => void (left = to) },
      getBoundingClientRect: { value: () => new DOMRect(0, 0, room, 30) },
    });
    list.scrollTo = ((to: ScrollToOptions) => {
      left = Math.min(to.left ?? 0, made.length * WIDTH - room);
    }) as typeof list.scrollTo;
    screen.getAllByRole('tab').forEach((tab, i) => {
      tab.getBoundingClientRect = () => new DOMRect(i * WIDTH - left, 0, WIDTH, 30);
    });
    const resize = (to: number) => {
      room = to;
      act(() => resized());
    };
    // Its size is told once at first, as a browser does
    resize(room);
    const close = async (id: string, active: string) => {
      made = made.filter(tab => tab.id !== id);
      // The scroll bar measures the tabs a moment later
      await act(() => {
        rerender(draw(active));
        return Promise.resolve();
      });
    };
    return { list, resize, close, activate: (id: string) => rerender(draw(id)) };
  }

  beforeEach(() => {
    room = 400;
    const calls: (() => void)[] = [];
    resized = () => calls.forEach(call => call());
    jest.spyOn(window, 'ResizeObserver').mockImplementation(callback => {
      calls.push(() => callback([], {} as ResizeObserver));
      return { observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() };
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it('keeps the active tab in view', () => {
    const { list, resize, activate } = strip();
    activate('c');
    expect(list.scrollLeft).toBe(0);
    resize(220);
    expect(list.scrollLeft).toBe(80);
    // Narrower again, before the page told of the scroll
    room = 150;
    fireEvent.scroll(list);
    act(() => resized());
    expect(list.scrollLeft).toBe(150);
  });

  it('leaves it where the reader scrolled it out, until another tab is chosen', () => {
    const { list, resize, activate } = strip();
    activate('c');
    resize(220);
    list.scrollLeft = 0;
    fireEvent.scroll(list);
    resize(180);
    expect(list.scrollLeft).toBe(0);
    activate('b');
    expect(list.scrollLeft).toBe(20);
    resize(120);
    expect(list.scrollLeft).toBe(80);
  });

  it('keeps it in view again once a wider strip has shown it', () => {
    const { list, resize, activate } = strip();
    activate('c');
    resize(220);
    list.scrollLeft = 0;
    fireEvent.scroll(list);
    resize(400);
    resize(220);
    expect(list.scrollLeft).toBe(80);
  });

  it('stays where the reader scrolled it when another tab closes', async () => {
    const { list, resize, close } = strip();
    resize(150);
    list.scrollLeft = 120;
    fireEvent.scroll(list);
    await close('d', 'a');
    expect(list.scrollLeft).toBe(120);
  });
});
