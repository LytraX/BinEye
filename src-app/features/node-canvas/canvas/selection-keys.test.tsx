/** The keys of a sheet's selection, and above all where Delete doesn't take its nodes away */
import { useMemo, useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Popover } from '@ui/popover/popover';
import { TabStrip } from '@ui/tab-strip';
import { isTyping } from '@utils/typing-target';
import { useSidebarKeys } from '../monitor-sidebar/sidebar-keys';
import { inField, useSelectionKeys } from './selection-keys';

let mockOnMac = false;
jest.mock('@ui/menu/utils', () => ({
  ...jest.requireActual<object>('@ui/menu/utils'),
  get shownOnMac() {
    return mockOnMac;
  },
}));

let mockVSCode = false;
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  get isVSCode() {
    return mockVSCode;
  },
}));

const does = {
  clear: jest.fn(),
  remove: jest.fn(),
  rename: jest.fn(() => true),
  turn: jest.fn(() => true),
};
const selectAll = jest.fn();
const closeTab = jest.fn();
let selected: string[];
let show: (more: { popover?: boolean; behind?: boolean }) => void;

function Page() {
  const canvas = useRef<HTMLDivElement>(null);
  const [{ popover = false, behind = false }, setMore] = useState<Parameters<typeof show>[0]>({});
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  show = more => act(() => setMore(more));
  const elsewhere = useSidebarKeys('monitors');
  useSelectionKeys(
    useMemo(
      () => ({ canvas, selection: () => ({ selected, ...does }), selectAll, elsewhere }),
      [elsewhere]
    )
  );
  return (
    <main>
      <TabStrip
        tabs={['One', 'Two'].map(title => ({ id: title, title }))}
        activeId="One"
        onActivate={() => undefined}
        onClose={closeTab}
        closable
        closeLabel="Close"
        label="Sheets"
      />
      <button ref={setAnchor}>Beside</button>
      <div data-side-panel="monitors">
        <button>Monitor</button>
        <p>Its text</p>
      </div>
      <div style={{ visibility: behind ? 'hidden' : undefined }}>
        <div ref={canvas} data-node-canvas-container data-testid="canvas">
          <div data-node-canvas-node="a" data-testid="node" tabIndex={-1}>
            <div data-node-header>
              <button>More</button>
            </div>
            <input aria-label="Text" />
            <textarea aria-label="Lines" />
            <input type="checkbox" aria-label="Switch" />
            <button>In the node</button>
            <canvas role="application" aria-label="Bits" onPointerDown={e => e.preventDefault()} />
            <i data-node-control>MIN</i>
            <i>Plain</i>
            <div tabIndex={0} role="tree" aria-label="View" />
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
const key = (name: string, options = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...options });
/** The press, the focus it moves and its release */
function click(element: HTMLElement) {
  fireEvent.pointerDown(element);
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    element.focus();
  });
  fireEvent.pointerUp(element);
}

beforeAll(() => {
  // jsdom has none, and its plain event carries no button nor key
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  // jsdom lays nothing out: every element in the page is on the screen
  jest.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
});
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  mockOnMac = false;
  mockVSCode = false;
  selected = ['a', 'b'];
  jest.clearAllMocks();
});

describe('Delete', () => {
  beforeEach(() => void render(<Page />));

  const press = (element: HTMLElement) => {
    fireEvent.pointerDown(element);
    fireEvent.pointerUp(element);
  };

  it('takes the selection away after a press on the canvas, and the key is its own', () => {
    click(canvas());
    expect(key('Delete')).toBe(false);
    expect(does.remove).toHaveBeenCalledTimes(1);
    expect(does.remove).toHaveBeenCalledWith(['a', 'b']);
  });

  it.each(['node', 'More'])('takes it with the focus on a %s', name => {
    click(name === 'node' ? screen.getByTestId(name) : screen.getByText(name));
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it('is left alone with nothing selected', () => {
    selected = [];
    click(canvas());
    expect(key('Delete')).toBe(true);
    expect(does.remove).not.toHaveBeenCalled();
  });

  it.each(['Text', 'Lines', 'Switch', 'View'])('stays with a node’s own: %s', name => {
    click(screen.getByLabelText(name));
    expect(key('Delete')).toBe(true);
    mockOnMac = true;
    expect(key('Backspace')).toBe(true);
    expect(does.remove).not.toHaveBeenCalled();
  });

  it.each(['In the node', 'Beside'])('does nothing on a button: %s', name => {
    click(canvas());
    click(screen.getByText(name));
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
  });

  it('closes the tab in focus, and takes no node then nor once the tab is gone', () => {
    click(canvas());
    const tab = screen.getByRole('tab', { name: /Two/ });
    act(() => tab.focus());
    key('Delete');
    expect(closeTab).toHaveBeenCalledTimes(1);
    act(() => tab.blur());
    expect(document.body).toHaveFocus();
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
    click(canvas());
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it('does nothing after a button in a node that took no focus, until the next press', () => {
    press(screen.getByText('In the node'));
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
    press(screen.getByText('More'));
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it.each(['Bits', 'MIN'])(
    'does nothing after a press on a control that is no button: %s',
    name => {
      const control = () => screen.queryByLabelText(name) ?? screen.getByText(name);
      click(canvas());
      press(control());
      key('Delete');
      // The press moved no focus: it is still on the header's button
      click(screen.getByText('More'));
      press(control());
      expect(screen.getByText('More')).toHaveFocus();
      key('Delete');
      expect(does.remove).not.toHaveBeenCalled();
      press(screen.getByText('Plain'));
      key('Delete');
      expect(does.remove).toHaveBeenCalledTimes(1);
    }
  );

  it('does nothing where the press on a control gave the focus to its node', () => {
    fireEvent.pointerDown(screen.getByText('MIN'));
    act(() => screen.getByTestId('node').focus());
    fireEvent.pointerUp(screen.getByText('MIN'));
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
    act(() => screen.getByText('More').focus());
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it.each(['Text', 'In the node'])('does nothing after %s is left, until the next press', name => {
    const left = name === 'Text' ? screen.getByLabelText(name) : screen.getByText(name);
    click(left);
    // A second press in it moves no focus
    fireEvent.pointerDown(left);
    fireEvent.pointerUp(left);
    act(() => left.blur());
    expect(document.body).toHaveFocus();
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
    click(canvas());
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it('does nothing after a field drawn over the page is left', () => {
    click(canvas());
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    field.remove();
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
  });

  it('does nothing on a button drawn beside the page', () => {
    click(canvas());
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
    button.remove();
  });

  it('does nothing before any press on the canvas', () => {
    key('Delete');
    expect(does.remove).not.toHaveBeenCalled();
  });

  it('does nothing while a mouse button is held, nor for a key that repeats', () => {
    click(canvas());
    fireEvent.pointerDown(canvas());
    key('Delete');
    fireEvent.pointerUp(canvas());
    key('Delete', { repeat: true });
    expect(does.remove).not.toHaveBeenCalled();
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it.each(['menu', 'dialog', 'listbox'])('does nothing with a %s open', role => {
    click(canvas());
    const open = document.createElement('div');
    open.setAttribute('role', role);
    document.body.append(open);
    key('Delete');
    key('Escape');
    key('F2');
    expect(does.remove).not.toHaveBeenCalled();
    expect(does.clear).not.toHaveBeenCalled();
    expect(does.rename).not.toHaveBeenCalled();
    open.remove();
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it('does nothing with a popover without a role open, nor with the one of a dropped wire', () => {
    click(canvas());
    show({ popover: true });
    key('Delete');
    show({});
    const dropped = document.createElement('div');
    dropped.setAttribute('data-drop-add-popover', 'true');
    document.body.append(dropped);
    key('Delete');
    dropped.remove();
    expect(does.remove).not.toHaveBeenCalled();
    key('Delete');
    expect(does.remove).toHaveBeenCalledTimes(1);
  });

  it('does nothing, and no other key either, while the sheet is behind another', () => {
    click(canvas());
    show({ behind: true });
    for (const name of ['Delete', 'Escape', 'F2']) key(name);
    key('r', { altKey: true, code: 'KeyR' });
    for (const fn of Object.values(does)) expect(fn).not.toHaveBeenCalled();
  });

  it('leaves a key that something else took', () => {
    click(canvas());
    const take = (e: Event) => e.preventDefault();
    document.body.addEventListener('keydown', take);
    key('Delete');
    document.body.removeEventListener('keydown', take);
    expect(does.remove).not.toHaveBeenCalled();
  });

  it('is Backspace too on a Mac, and only there', () => {
    click(canvas());
    key('Backspace');
    expect(does.remove).not.toHaveBeenCalled();
    mockOnMac = true;
    key('Backspace');
    expect(does.remove).toHaveBeenCalledTimes(1);
    key('Backspace', { metaKey: true });
    expect(does.remove).toHaveBeenCalledTimes(1);
  });
});

describe('Ctrl+A', () => {
  beforeEach(() => void render(<Page />));
  const press = (options = { ctrlKey: true }) => key('a', options);

  it('selects the sheet’s nodes, wherever the focus is, and never the page’s text', () => {
    expect(press()).toBe(false);
    for (const at of [canvas(), screen.getByText('In the node'), screen.getByText('Beside')]) {
      click(at);
      expect(press()).toBe(false);
    }
    expect(key('a', { metaKey: true })).toBe(false);
    expect(selectAll).toHaveBeenCalledTimes(5);
  });

  it.each(['Text', 'Lines'])('stays with a field: %s', name => {
    click(screen.getByLabelText(name));
    expect(press()).toBe(true);
    expect(selectAll).not.toHaveBeenCalled();
  });

  it.each(['Switch', 'Monitor', 'Its text'])('selects the nodes after a click on: %s', name => {
    click(screen.queryByLabelText(name) ?? screen.getByText(name));
    expect(press()).toBe(false);
    expect(selectAll).toHaveBeenCalledTimes(1);
  });

  it.each(['In the node', 'Beside', 'MIN', 'Switch', 'View', 'Monitor', 'Its text', 'Two'])(
    'gives Delete to the canvas, until the next press on a control: %s',
    name => {
      const control = () =>
        screen.queryByRole('tab', { name }) ??
        screen.queryByLabelText(name) ??
        screen.getByText(name);
      click(control());
      press();
      key('Delete');
      expect(closeTab).not.toHaveBeenCalled();
      expect(does.remove).toHaveBeenCalledTimes(1);
      click(control());
      key('Delete');
      expect(does.remove).toHaveBeenCalledTimes(1);
    }
  );

  it('does nothing under what is open over the sheet, the page’s text not selected either', () => {
    click(canvas());
    show({ popover: true });
    expect(press()).toBe(false);
    expect(selectAll).not.toHaveBeenCalled();
  });

  it('stays with another sheet shown', () => {
    click(canvas());
    show({ behind: true });
    expect(press()).toBe(true);
    expect(selectAll).not.toHaveBeenCalled();
  });

  it('refuses the text selection that VS Code asks for after it, and no later one', () => {
    const starts = () => fireEvent(document.body, new Event('selectstart', SELECT));
    const SELECT = { bubbles: true, cancelable: true };
    press();
    expect(starts()).toBe(true);
    mockVSCode = true;
    press();
    expect(starts()).toBe(false);
    expect(starts()).toBe(true);
  });

  it('changes no selection while a mouse button is held', () => {
    fireEvent.pointerDown(canvas());
    expect(press()).toBe(false);
    fireEvent.pointerUp(canvas());
    expect(selectAll).not.toHaveBeenCalled();
  });
});

it('Escape clears, F2 renames and Alt+R turns, none of them while typing', () => {
  render(<Page />);
  const keys = () => {
    key('Escape');
    key('F2');
    key('r', { altKey: true, code: 'KeyR' });
  };
  click(screen.getByLabelText('Text'));
  keys();
  for (const fn of Object.values(does)) expect(fn).not.toHaveBeenCalled();
  click(canvas());
  keys();
  expect(does.clear).toHaveBeenCalledTimes(1);
  expect(does.rename).toHaveBeenCalledTimes(1);
  expect(does.turn).toHaveBeenCalledTimes(1);
});

it('an Escape that closes a list leaves the selection, the next one clears it', () => {
  render(<Page />);
  click(canvas());
  const list = document.createElement('div');
  list.setAttribute('role', 'listbox');
  document.body.append(list);
  const close = () => list.remove();
  document.body.addEventListener('keydown', close);
  key('Escape');
  document.body.removeEventListener('keydown', close);
  expect(list.isConnected).toBe(false);
  expect(does.clear).not.toHaveBeenCalled();
  key('Escape');
  expect(does.clear).toHaveBeenCalledTimes(1);
});

describe('whose Escape and F2 are', () => {
  /** A document fragment, the element `[data-focus]` in it returned */
  function focusIn(html: string): Element {
    document.body.innerHTML = html;
    return document.querySelector('[data-focus]') as Element;
  }

  it('leaves them to a sheet tab and to the picker’s list', () => {
    expect(
      inField(
        focusIn('<div data-bm-sheet-tabs><button role="tab" data-focus>Sheet 1</button></div>')
      )
    ).toBe(true);
    expect(
      inField(focusIn('<div data-picker-list-wrap><div role="option" data-focus>Input</div></div>'))
    ).toBe(true);
  });

  it('gives them to the sheet from a button, a node or a canvas', () => {
    expect(
      inField(focusIn('<div data-node-canvas-node="c1"><button data-focus>Fold</button></div>'))
    ).toBe(false);
    expect(inField(focusIn('<div data-node-canvas-node="c1" data-focus></div>'))).toBe(false);
    expect(inField(focusIn('<div data-focus></div>'))).toBe(false);
  });

  it('keeps them in a field: one typed into, or one left by Escape inside a node', () => {
    expect(inField(focusIn('<input data-focus />'))).toBe(true);
    expect(
      inField(focusIn('<div data-node-canvas-node="i1"><div tabindex="0" data-focus></div></div>'))
    ).toBe(true);
  });

  it('answers the same for an element of another window, whose classes aren’t the page’s', () => {
    document.body.innerHTML = '<iframe></iframe>';
    const other = document.querySelector('iframe')?.contentDocument as Document;
    other.body.innerHTML = '<input /><button role="tab">Tab</button><p>x</p>';
    const at = (selector: string) => other.querySelector(selector);
    expect(isTyping(at('input'))).toBe(true);
    expect(inField(at('input'))).toBe(true);
    expect(inField(at('[role="tab"]'))).toBe(true);
    // (jsdom says nothing of contenteditable)
    expect(isTyping(at('p'))).toBeFalsy();
    expect(inField(at('p'))).toBe(false);
  });
});
