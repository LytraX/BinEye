/**
 * A tab dragged in its strip, and moved by its keys: where it goes, what ends a drag with nothing
 * changed, and what goes on around it
 */
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { followUser, userIsBusy } from '@features/agents/user-busy';
import { TabStrip, type TabStripItem, type TabStripProps } from './tab-strip';

const WIDTH = 100;
const HEIGHT = 30;
let room: number;
let scrolled: number;

/** Tabs of a hundred pixels, one beside the other from the corner of a window's page */
function layOut(win: Window & typeof globalThis) {
  jest.spyOn(win.Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element
  ) {
    if (this.getAttribute('role') !== 'tab') return new DOMRect(0, 0, room, HEIGHT);
    const at = [...(this.parentElement?.children ?? [])].indexOf(this);
    return new DOMRect(at * WIDTH - scrolled, 0, WIDTH, HEIGHT);
  });
}

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollTo = () => undefined;
  layOut(window);
});
afterAll(() => jest.restoreAllMocks());

const activate = jest.fn();
const move = jest.fn();
beforeEach(() => {
  room = 1000;
  scrolled = 0;
  jest.clearAllMocks();
});

const items = (names: string): TabStripItem[] =>
  [...names].map(name => ({
    id: name.toLowerCase(),
    title: name,
    // The temporary one is the capital
    temporary: name !== name.toLowerCase(),
  }));

let setTabs: (names: string) => void;
function Strip({ names, ...props }: { names: string } & Partial<TabStripProps>) {
  const [tabs, set] = useState(() => items(names));
  setTabs = next => act(() => set(items(next)));
  return (
    <TabStrip
      label="Sheets"
      tabs={tabs}
      activeId="a"
      onActivate={activate}
      onMove={(id, index) => {
        move(id, index);
        set(was => {
          const next = was.filter(tab => tab.id !== id);
          next.splice(index, 0, was.find(tab => tab.id === id) as TabStripItem);
          return next;
        });
      }}
      {...(props as object)}
    />
  );
}

const tab = (id: string) => document.querySelector(`[data-tab-id="${id}"]`) as HTMLElement;
const order = () =>
  screen
    .getAllByRole('tab')
    .map(el => el.dataset.tabId)
    .join('');
const ghost = () => document.querySelector<HTMLElement>('[data-tab-ghost]');
const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
const line = () => document.querySelector<HTMLElement>('[data-tab-drop-line]')?.style.left;

const at = (clientX: number, clientY = 15) => ({ clientX, clientY, button: 0 });
const press = (id: string, x: number) => fireEvent.mouseDown(tab(id), { ...at(x), buttons: 1 });
const to = (x: number, y?: number) =>
  fireEvent.mouseMove(cover() ?? document.body, { ...at(x, y), buttons: 1 });
/** The release, and the click a browser makes of it, on what is under the pointer */
function letGo(x: number, y?: number) {
  const on = cover() ?? screen.getAllByRole('tab')[0];
  fireEvent.mouseUp(on, at(x, y));
  const under = Math.floor((x + scrolled) / WIDTH);
  fireEvent.click(screen.getAllByRole('tab')[under] ?? document.body, { ...at(x, y), detail: 1 });
}
function drag(id: string, from: number, x: number, y?: number) {
  press(id, from);
  to((from + x) / 2, y);
  to(x, y);
  letGo(x, y);
}

describe('let go in the strip', () => {
  it.each([
    ['before the first', 'c', 220, 10, 'cabd'],
    ['after the last', 'a', 20, 390, 'bcda'],
    ['past the last', 'a', 20, 900, 'bcda'],
    ['between two', 'a', 20, 240, 'bacd'],
    ['a place further on', 'b', 150, 260, 'acbd'],
    ['a place back', 'c', 250, 130, 'acbd'],
  ])('%s it is there', (_name, id, from, x, wanted) => {
    render(<Strip names="abcd" />);
    drag(id, from, x);
    expect(order()).toBe(wanted);
    expect(move).toHaveBeenCalledTimes(1);
    expect(activate).not.toHaveBeenCalled();
    expect([ghost(), cover(), line()]).toEqual([null, null, undefined]);
  });

  it('shows the place on the way, the ghost and the tab’s own place dimmed', () => {
    render(<Strip names="abcd" />);
    press('d', 350);
    to(346);
    expect(ghost()).toBeNull();
    to(240);
    expect(line()).toBe('199px');
    expect(ghost()).toHaveTextContent('d');
    expect(ghost()?.style.transform).toBe('translate(250px, 25px)');
    expect(tab('d').dataset.tabDragged).toBe('');
    to(5);
    expect(line()).toBe('0px');
    // Its own place: no line, and nothing said against it
    to(330);
    expect([line(), cover()?.style.cursor]).toEqual([undefined, 'grabbing']);
    letGo(330);
    expect(move).not.toHaveBeenCalled();
  });

  it('is a drag by a release alone, after a flick', () => {
    render(<Strip names="abcd" />);
    press('a', 20);
    letGo(390);
    expect(order()).toBe('bcda');
    expect(activate).not.toHaveBeenCalled();
  });
});

describe('the temporary tab', () => {
  it('stays the last: another one goes before it', () => {
    render(<Strip names="abcT" />);
    press('a', 20);
    to(390);
    expect(line()).toBe('299px');
    letGo(390);
    expect(order()).toBe('bcat');
  });

  it('goes among the others, and stays at the end', () => {
    render(<Strip names="abcT" />);
    drag('t', 350, 900);
    expect(move).not.toHaveBeenCalled();
    drag('t', 350, 130);
    expect(move).toHaveBeenCalledWith('t', 1);
  });
});

describe('a press that slips', () => {
  it.each([3, 5, 12, 45])('%s px on its own tab is a click', px => {
    render(<Strip names="abcd" />);
    press('b', 150);
    to(150 + px, 20);
    // The browser makes a click of a release on the tab alone
    expect(cover()?.style.pointerEvents ?? 'none').toBe('none');
    letGo(150 + px, 20);
    expect([move.mock.calls, activate.mock.calls]).toEqual([[], [['b']]]);
    expect([ghost(), cover()]).toEqual([null, null]);
  });

  it('is none once it has been off the tab, let go there or not', () => {
    render(<Strip names="abcd" />);
    press('b', 150);
    to(150, 45);
    expect(cover()?.style.pointerEvents).toBe('');
    to(160);
    letGo(160);
    press('b', 195);
    to(205);
    letGo(205);
    expect([move.mock.calls, activate.mock.calls]).toEqual([[], []]);
  });
});

describe('nothing changes', () => {
  it('for a press that hardly moves: it is a click', () => {
    render(<Strip names="abcd" />);
    press('b', 150);
    to(153);
    letGo(153);
    expect(move).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledWith('b');
  });

  it('let go below the strip, where the pointer says so', () => {
    render(<Strip names="abcd" />);
    press('b', 150);
    to(350, 60);
    expect([line(), cover()?.style.cursor]).toEqual([undefined, 'not-allowed']);
    letGo(350, 60);
    expect([move.mock.calls, activate.mock.calls, ghost()]).toEqual([[], [], null]);
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(document.body, { key: 'Escape' })],
    ['the window loses the focus', () => fireEvent.blur(window)],
    ['a release was missed', () => fireEvent.mouseMove(document.body, { ...at(390), buttons: 0 })],
    ['another button is let go', () => fireEvent.mouseUp(document.body, { ...at(390), button: 2 })],
    ['its tab goes', () => setTabs('bcd')],
    ['the menu opens', () => fireEvent.contextMenu(tab('a'))],
  ])('when %s', (_name, end) => {
    render(<Strip names="abcd" />);
    press('a', 20);
    to(390);
    expect(ghost()).not.toBeNull();
    end();
    expect([ghost(), cover(), line()]).toEqual([null, null, undefined]);
    // The button is still down, and then let go over a tab
    to(230);
    expect(ghost()).toBeNull();
    letGo(230);
    expect([move.mock.calls, activate.mock.calls]).toEqual([[], []]);
    // The next click counts
    press('b', 150);
    letGo(150);
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it('when another document’s tabs come, with the same ids', () => {
    const { rerender } = render(<Strip names="abcd" scope="1" />);
    press('a', 20);
    to(390);
    rerender(<Strip names="abcd" scope="2" />);
    expect(ghost()).toBeNull();
    letGo(390);
    expect(move).not.toHaveBeenCalled();
  });

  it('when the strip goes', () => {
    const { unmount } = render(<Strip names="abcd" />);
    press('a', 20);
    to(390);
    unmount();
    expect([cover(), ghost()]).toEqual([null, null]);
  });

  it('by a press on a button of the tab, with another mouse button, or without an owner for it', () => {
    const { rerender } = render(<Strip names="abcd" onClose={jest.fn()} />);
    fireEvent.mouseDown(tab('b').querySelector('[data-tab-close]') as Element, at(180));
    to(390);
    expect(ghost()).toBeNull();
    fireEvent.mouseDown(tab('b'), { ...at(150), button: 1 });
    fireEvent.mouseMove(document.body, { ...at(390), buttons: 4 });
    expect(ghost()).toBeNull();
    rerender(<Strip names="abcd" onMove={undefined} />);
    press('b', 150);
    to(390);
    expect(ghost()).toBeNull();
  });
});

it('follows the tabs that come and go on the way', () => {
  render(<Strip names="abcd" />);
  press('a', 20);
  to(260);
  expect(line()).toBe('299px');
  setTabs('acd');
  expect(line()).toBe('299px');
  // The pointer is where it was, over other tabs
  setTabs('xyacd');
  expect(line()).toBeUndefined();
  setTabs('cdxea');
  expect(line()).toBe('299px');
  setTabs('cade');
  letGo(260);
  expect(order()).toBe('cdae');
});

it('starts nowhere but on the tab itself', () => {
  const [first, ...rest] = items('abcd');
  const status = createPortal(<b data-testid="popover">more</b>, document.body);
  render(<Strip names="" tabs={[{ ...first, status }, ...rest]} />);
  // React has the press on the tab that draws the popover
  fireEvent.mouseDown(screen.getByTestId('popover'), { ...at(20), buttons: 1 });
  to(390);
  expect([ghost(), cover()]).toEqual([null, null]);
});

it('leaves a click by the keys alone after a drag', () => {
  render(<Strip names="abcd" />);
  drag('a', 20, 390);
  fireEvent.click(tab('c'), { detail: 0 });
  expect(activate).toHaveBeenCalledWith('c');
});

it('goes on in the strip’s own window, whatever happens in the page’s', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const win = frame.contentWindow as Window & typeof globalThis;
  layOut(win);
  win.Element.prototype.scrollTo = () => undefined;
  const container = win.document.body.appendChild(win.document.createElement('div'));
  render(<Strip names="abcd" />, { container });
  const there = <T extends Element>(what: string) => win.document.querySelector<T>(what);
  const el = there('[data-tab-id="a"]') as Element;
  fireEvent.mouseDown(el, { ...at(20), buttons: 1 });
  fireEvent.mouseMove(win.document.body, { ...at(390), buttons: 1 });
  expect(there('[data-tab-ghost]')).toHaveTextContent('a');
  expect(there('[data-drag-cover]')).not.toBeNull();
  expect([ghost(), cover()]).toEqual([null, null]);
  fireEvent.blur(window);
  fireEvent.mouseUp(document.body, at(150));
  expect(there('[data-tab-ghost]')).not.toBeNull();
  fireEvent.mouseUp(there('[data-drag-cover]') as Element, at(390));
  fireEvent.click(el, { ...at(390), detail: 1 });
  expect([move.mock.calls, activate.mock.calls]).toEqual([[['a', 3]], []]);
  expect(there('[data-drag-cover]')).toBeNull();
  // Escape is that window's too
  fireEvent.mouseDown(el, { ...at(320), buttons: 1 });
  fireEvent.mouseMove(win.document.body, { ...at(10), buttons: 1 });
  fireEvent.keyDown(win.document.body, { key: 'Escape' });
  expect(there('[data-tab-ghost]')).toBeNull();
  frame.remove();
});

it('keeps the strip where it is, whichever tab is active', () => {
  room = 250;
  const scrolls = jest.spyOn(Element.prototype, 'scrollTo');
  render(<Strip names="abcdef" activeId="f" />);
  press('b', 120);
  to(150, 200);
  scrolls.mockClear();
  setTabs('abcdefg');
  expect(scrolls).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: 'Escape' });
  setTabs('abcdef');
  expect(scrolls).toHaveBeenCalled();
  scrolls.mockRestore();
});

it('leaves Escape to the page while it is only a press', () => {
  render(<Strip names="abcd" />);
  press('a', 20);
  const event = createEvent.keyDown(document.body, { key: 'Escape' });
  fireEvent(document.body, event);
  expect(event.defaultPrevented).toBe(false);
  letGo(20);
});

it('keeps an agent waiting', () => {
  followUser();
  render(<Strip names="abcd" />);
  const pointer = (type: string, buttons: number) => {
    const event = Object.assign(new Event(type, { bubbles: true }), { buttons });
    fireEvent(cover() ?? tab('a'), event);
  };
  pointer('pointerdown', 1);
  press('a', 20);
  pointer('pointermove', 1);
  to(390);
  expect(userIsBusy()).toBe(true);
  pointer('pointerup', 0);
  letGo(390);
  expect(userIsBusy()).toBe(false);
});

describe('near an end of a strip that scrolls', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let asked = 0;
  let now = 1000;
  let spies: jest.SpyInstance[];
  const run = (count: number) =>
    act(() => {
      for (let i = 0; i < count; i++) {
        now += 16;
        const due = [...frames.values()];
        frames.clear();
        for (const frame of due) frame(now);
      }
    });
  beforeEach(() => {
    room = 250;
    frames.clear();
    spies = [
      jest.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
        frames.set(++asked, callback);
        return asked;
      }),
      jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(id => void frames.delete(id)),
    ];
  });
  afterEach(() => spies.forEach(spy => spy.mockRestore()));
  const list = () => {
    const el = screen.getByRole('tablist');
    Object.defineProperty(el, 'scrollLeft', {
      get: () => scrolled,
      set: (left: number) => (scrolled = Math.max(0, Math.min(left, 800 - room))),
    });
    return el;
  };

  it('a slow click that slips stays one', () => {
    render(<Strip names="abcdefgh" />);
    list();
    press('c', 238);
    to(245);
    run(30);
    expect(scrolled).toBe(0);
    letGo(245);
    expect([move.mock.calls, activate.mock.calls]).toEqual([[], [['c']]]);
    // Off it past the end, though the tab goes on there
    press('c', 245);
    to(260);
    to(248);
    run(30);
    expect(scrolled).toBeGreaterThan(0);
  });

  it('an order from elsewhere shows the active tab, a drag leaves the strip where it is', () => {
    render(<Strip names="abcdefgh" />);
    const shown = jest.fn();
    list().scrollTo = shown;
    press('a', 20);
    to(120);
    to(240);
    run(200);
    letGo(240);
    expect([order(), scrolled, shown.mock.calls]).toEqual(['bcdefgha', 550, []]);
    // Undone
    setTabs('abcdefgh');
    expect(shown).toHaveBeenLastCalledWith({ left: 0, behavior: 'instant' });
  });

  it('the strip scrolls, and the place with it', () => {
    render(<Strip names="abcdefgh" />);
    list();
    press('a', 20);
    to(120);
    run(10);
    expect(scrolled).toBe(0);
    to(240);
    run(200);
    expect(scrolled).toBe(550);
    expect(line()).toBe('248px');
    letGo(240);
    expect(order()).toBe('bcdefgha');
    run(5);
    // From the other end, back
    press('h', 100);
    to(5);
    run(200);
    expect(scrolled).toBe(0);
    letGo(5);
    expect(order()).toBe('hbcdefga');
  });
});

describe('by the keys', () => {
  const key = (name: string) =>
    fireEvent.keyDown(document.activeElement as Element, {
      key: name,
      ctrlKey: true,
      shiftKey: true,
    });

  it('goes one place with the focus, and no further than the ends', () => {
    render(<Strip names="abcd" />);
    act(() => tab('b').focus());
    key('ArrowRight');
    expect(order()).toBe('acbd');
    expect(tab('b')).toHaveFocus();
    key('ArrowRight');
    key('ArrowRight');
    expect(order()).toBe('acdb');
    for (let i = 0; i < 5; i++) key('ArrowLeft');
    expect(order()).toBe('bacd');
    expect(tab('b')).toHaveFocus();
    expect(move).toHaveBeenCalledTimes(5);
    expect(activate).not.toHaveBeenCalled();
  });

  it('never passes the temporary one', () => {
    render(<Strip names="abT" />);
    act(() => tab('b').focus());
    key('ArrowRight');
    expect(move).not.toHaveBeenCalled();
    act(() => tab('t').focus());
    key('ArrowLeft');
    expect(move).toHaveBeenCalledWith('t', 1);
  });
});
