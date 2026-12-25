/** Working with several nodes, held to the same on every tool's own sheet, through its page */
import { act, fireEvent, screen } from '@testing-library/react';

export const nodeElement = (id: string) =>
  document.getElementById(`calc-node-${id}`) as HTMLElement;

/** What a node is dragged by: its header, or a Reroute's dot */
export const gripOf = (id: string) =>
  nodeElement(id).querySelector<HTMLElement>('[data-node-header], [data-junction]') as HTMLElement;

export const press = (element: HTMLElement, at = { x: 0, y: 0 }, options = {}) => {
  const init = { clientX: at.x, clientY: at.y, buttons: 1, ...options };
  fireEvent.pointerDown(element, init);
  fireEvent.mouseDown(element, init);
};
export const moveMouse = (x: number, y: number) =>
  fireEvent.mouseMove(window, { clientX: x, clientY: y, buttons: 1 });
export const release = (x = 0, y = 0) => {
  fireEvent.pointerUp(document.body, { clientX: x, clientY: y });
  fireEvent.mouseUp(document.body, { clientX: x, clientY: y });
};
export function click(element: HTMLElement, options = {}) {
  fireEvent.pointerDown(element, options);
  fireEvent.mouseDown(element, options);
  fireEvent.pointerUp(element, options);
  fireEvent.mouseUp(element, options);
}
export const pressKey = (name: string, options = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...options });

/** What jsdom has not, and every node measured 100 × 40 */
export function setUpPage() {
  // jsdom has none, and its plain event carries no button nor key
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  // jsdom lays nothing out: what isn't hidden is on the screen (a closed select's list is hidden)
  jest.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
    const hidden = this.closest('[style*="display: none"]');
    return (hidden ? [] : [{}]) as unknown as DOMRectList;
  });
  jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
}

/** A sheet of `a`, `b` and `c`, in this order, and how the tool's stores are read and changed */
export interface SheetOfThree {
  a: string;
  b: string;
  /** Beside the two: never moved, selected or taken away with them */
  c: string;
  nodes(): readonly { id: string; x: number; y: number }[];
  selected(): readonly string[];
  /** The nodes back to front */
  order(): readonly string[];
  history(direction: 'undo' | 'redo'): void;
  remove(id: string): void;
  /** A wire out of `a` into `b` */
  wire(): void;
}

export const rightClick = (element: HTMLElement) => {
  fireEvent.pointerDown(element, { button: 2 });
  fireEvent.contextMenu(element, { button: 2, clientX: 5, clientY: 5 });
};
export const menuItem = (name: string) =>
  screen.queryAllByRole('menuitem').find(item => item.textContent.startsWith(name));
/** The open menu's items, without their shortcuts, a greyed one with its reason */
const menuItems = () =>
  screen.queryAllByRole('menuitem').map(item => {
    const texts = [...item.querySelectorAll('span, div')].filter(
      part => !part.children.length && part.textContent !== ''
    );
    return item.getAttribute('aria-disabled') === 'true'
      ? `${texts.map(part => part.textContent).join(', ')} (greyed)`
      : texts[0].textContent;
  });

/** The menu of each of these nodes, selected with `other`, begins with `block`; alone it has none */
export function expectBlockOnEvery(
  nodes: readonly { id: string; kind: string }[],
  other: string,
  block: readonly string[]
) {
  for (const { id, kind } of nodes) {
    click(gripOf(other));
    click(gripOf(id), { shiftKey: true });
    rightClick(gripOf(id));
    const items = menuItems();
    expect({ kind, items: items.slice(0, block.length) }).toEqual({ kind, items: block });
    // Its own come after them, without a *Bypass* of its own, and no key named beside its *Delete*
    expect({ kind, copyId: items.lastIndexOf('Copy ID') >= block.length }).toEqual({
      kind,
      copyId: true,
    });
    const own = screen.getAllByRole('menuitem').slice(block.length);
    expect(own.filter(item => /DELETE|^Bypass|^Turn on/.test(item.textContent))).toEqual([]);
    fireEvent.keyDown(document.body, { key: 'Escape' });

    click(gripOf(id));
    rightClick(gripOf(id));
    const alone = menuItems();
    expect({ kind, both: alone.filter(item => block.includes(item)) }).toEqual({
      kind,
      both: block.filter(item => /^(Select connected|Frame$)/.test(item)),
    });
    fireEvent.keyDown(document.body, { key: 'Escape' });
  }
}

export function menuOfSeveral(sheet: () => SheetOfThree) {
  const selected = () => [...sheet().selected()].sort();
  const CONNECTED = 'Select connected nodes';

  describe('Select connected nodes, in a node’s menu', () => {
    it('takes all that the node is wired to, against the wire too', () => {
      sheet().wire();
      for (const id of [sheet().a, sheet().b]) {
        rightClick(gripOf(id));
        fireEvent.click(menuItem(CONNECTED) as HTMLElement);
        expect(selected()).toEqual([sheet().a, sheet().b].sort());
        expect(menuItem(CONNECTED)).toBeUndefined();
        click(gripOf(sheet().c));
      }
    });

    it('on one of several, takes what they all are wired to', () => {
      sheet().wire();
      click(gripOf(sheet().a));
      click(gripOf(sheet().c), { shiftKey: true });
      rightClick(gripOf(sheet().c));
      expect(selected()).toEqual([sheet().a, sheet().c].sort());
      fireEvent.click(menuItem(CONNECTED) as HTMLElement);
      expect(selected()).toEqual([sheet().a, sheet().b, sheet().c].sort());
    });

    it('Delete the selected nodes takes them all, in one step, and no other', () => {
      click(gripOf(sheet().a));
      click(gripOf(sheet().b), { shiftKey: true });
      rightClick(gripOf(sheet().b));
      fireEvent.click(menuItem('Delete the selected nodes') as HTMLElement);
      expect(sheet().nodes()).toHaveLength(1);
      expect(sheet().nodes()[0].id).toBe(sheet().c);
      sheet().history('undo');
      expect(sheet().nodes()).toHaveLength(3);
    });

    it('is greyed when it would add nothing', () => {
      sheet().wire();
      rightClick(gripOf(sheet().c));
      expect(menuItem(CONNECTED)).toHaveAttribute('aria-disabled', 'true');
      expect(menuItem(CONNECTED)).toHaveTextContent('Nothing to add');
      fireEvent.click(menuItem(CONNECTED) as HTMLElement);
      expect(selected()).toEqual([sheet().c]);
      pressKey('Escape');
      expect(menuItem(CONNECTED)).toBeUndefined();
    });
  });
}

export function dragsSeveral(sheet: () => SheetOfThree) {
  const at = (id: string) => {
    const node = sheet()
      .nodes()
      .find(n => n.id === id);
    return node && [node.x, node.y];
  };
  const places = () => [sheet().a, sheet().b, sheet().c].map(at);
  const by = (from: ReturnType<typeof places>, x: number, y: number, moved: boolean[]) =>
    from.map((place, i) => (place && moved[i] ? [place[0] + x, place[1] + y] : place));
  const selected = () => [...sheet().selected()].sort();
  const those = (...names: ('a' | 'b' | 'c')[]) => names.map(name => sheet()[name]).sort();
  const selectTwo = () => {
    click(gripOf(sheet().a));
    click(gripOf(sheet().b), { shiftKey: true });
    expect(selected()).toEqual(those('a', 'b'));
  };
  const SHIFT = { shiftKey: true };

  describe('a press on a header or a dot, then a click or a drag', () => {
    it('plain, on a node not selected: it alone, at once', () => {
      selectTwo();
      const before = places();
      press(gripOf(sheet().c));
      expect(selected()).toEqual(those('c'));
      moveMouse(1, 0);
      moveMouse(30, 20);
      release();
      expect(places()).toEqual(by(before, 30, 20, [false, false, true]));
      expect(selected()).toEqual(those('c'));
    });

    it('plain, on one of several: it alone at the release, and a drag moves them all', () => {
      selectTwo();
      const before = places();
      press(gripOf(sheet().a));
      expect(selected()).toEqual(those('a', 'b'));
      moveMouse(3, 2);
      release();
      expect(selected()).toEqual(those('a'));
      expect(places()).toEqual(before);

      click(gripOf(sheet().b), SHIFT);
      press(gripOf(sheet().a));
      moveMouse(30, 20);
      expect(places()).toEqual(before);
      release();
      expect(places()).toEqual(by(before, 30, 20, [true, true, false]));
      expect(selected()).toEqual(those('a', 'b'));
    });

    it('with Shift, on a node not selected: it joins at once, and a drag moves it too', () => {
      click(gripOf(sheet().a));
      const before = places();
      press(gripOf(sheet().b), { x: 0, y: 0 }, SHIFT);
      expect(selected()).toEqual(those('a', 'b'));
      release();
      expect(selected()).toEqual(those('a', 'b'));
      click(gripOf(sheet().a));
      press(gripOf(sheet().b), { x: 0, y: 0 }, SHIFT);
      moveMouse(-10, 40);
      release();
      expect(places()).toEqual(by(before, -10, 40, [true, true, false]));
      expect(selected()).toEqual(those('a', 'b'));
    });

    it('with Shift or Ctrl, on a selected node: it leaves at the release, and a drag moves all', () => {
      selectTwo();
      const before = places();
      for (const [id, options] of [
        [sheet().a, SHIFT],
        [sheet().b, { ctrlKey: true }],
      ] as const) {
        press(gripOf(id), { x: 0, y: 0 }, options);
        expect(selected()).toEqual(those('a', 'b'));
        release();
        expect(selected()).toEqual(id === sheet().a ? those('b') : those('a'));
        click(gripOf(id), SHIFT);
      }
      press(gripOf(sheet().b), { x: 0, y: 0 }, SHIFT);
      moveMouse(12, 0);
      release();
      expect(places()).toEqual(by(before, 12, 0, [true, true, false]));
      expect(selected()).toEqual(those('a', 'b'));
    });

    it('elsewhere on one of several: it alone, at once', () => {
      selectTwo();
      press(nodeElement(sheet().a));
      expect(selected()).toEqual(those('a'));
      release();
    });
  });

  it('dragged nodes come to the front as they were among themselves; one clicked, alone', () => {
    const { a, b, c } = sheet();
    selectTwo();
    click(gripOf(c));
    click(gripOf(a));
    click(gripOf(b), SHIFT);
    expect(sheet().order()).toEqual([c, a, b]);
    click(gripOf(c));
    selectTwo();
    press(gripOf(a));
    expect(sheet().order()).toEqual([c, a, b]);
    moveMouse(9, 9);
    release();
    expect(sheet().order()).toEqual([c, a, b]);
    click(gripOf(a));
    expect(sheet().order()).toEqual([c, b, a]);
  });

  it('a drag of several is one step, whose undo and redo select them', () => {
    selectTwo();
    const before = places();
    press(gripOf(sheet().a));
    moveMouse(30, 20);
    release();
    const after = places();
    click(gripOf(sheet().c));
    sheet().history('undo');
    expect(places()).toEqual(before);
    expect(selected()).toEqual(those('a', 'b'));
    sheet().history('redo');
    expect(places()).toEqual(after);
    expect(selected()).toEqual(those('a', 'b'));
  });

  it('a node taken away while it is dragged stays away, and the others are moved', () => {
    selectTwo();
    const before = places();
    press(gripOf(sheet().a));
    moveMouse(10, 0);
    act(() => sheet().remove(sheet().b));
    moveMouse(30, 20);
    release();
    const [a, , c] = by(before, 30, 20, [true, true, false]);
    expect(places()).toEqual([a, undefined, c]);
    expect(selected()).toEqual(those('a'));
  });

  it('one pressed and taken away before the release is not selected', () => {
    selectTwo();
    press(gripOf(sheet().a));
    act(() => sheet().remove(sheet().a));
    release();
    expect(selected()).toEqual(those('b'));
  });

  it('Escape puts several back, selected; a window that loses the focus drops them', () => {
    selectTwo();
    const before = places();
    const drawn = nodeElement(sheet().b).style.transform;
    press(gripOf(sheet().a));
    moveMouse(30, 20);
    expect(nodeElement(sheet().b).style.transform).not.toBe(drawn);
    pressKey('Escape');
    expect(nodeElement(sheet().b).style.transform).toBe(drawn);
    release(30, 20);
    expect(places()).toEqual(before);
    expect(selected()).toEqual(those('a', 'b'));
    press(gripOf(sheet().a));
    moveMouse(30, 20);
    fireEvent.blur(window);
    moveMouse(90, 90);
    release();
    expect(places()).toEqual(by(before, 30, 20, [true, true, false]));
  });

  it('Escape before several have moved gives the drag up too', () => {
    selectTwo();
    const before = places();
    press(gripOf(sheet().a));
    pressKey('Escape');
    moveMouse(30, 20);
    release(30, 20);
    expect(places()).toEqual(before);
    expect(selected()).toEqual(those('a', 'b'));
  });

  it('one node alone moves with the first pixel', () => {
    const before = places();
    press(gripOf(sheet().a));
    moveMouse(1, 0);
    release();
    expect(places()).toEqual(by(before, 1, 0, [true, false, false]));
  });

  it('Escape puts one node back too, selected, moved or not yet, and it is no step', () => {
    const before = places();
    const drawn = nodeElement(sheet().a).style.transform;
    press(gripOf(sheet().b));
    moveMouse(8, 0);
    release();
    const last = places();
    for (const moved of [true, false]) {
      press(gripOf(sheet().a));
      if (moved) moveMouse(30, 20);
      expect(nodeElement(sheet().a).style.transform !== drawn).toBe(moved);
      pressKey('Escape');
      expect(nodeElement(sheet().a).style.transform).toBe(drawn);
      moveMouse(60, 60);
      release(60, 60);
      expect(places()).toEqual(last);
      expect(selected()).toEqual(those('a'));
    }
    // The step before it is the last one
    sheet().history('undo');
    expect(places()).toEqual(before);
  });
}

export function boxSelects(sheet: () => SheetOfThree) {
  const canvas = () => document.querySelector('[data-node-canvas-container]') as HTMLElement;
  const outlined = () =>
    sheet()
      .nodes()
      .filter(({ id }) => nodeElement(id).style.outline)
      .map(({ id }) => id);
  const SHIFT = { shiftKey: true };

  it('a box takes the two it touches and never the third; Shift and a click change nothing', () => {
    const { a, b, c } = sheet();
    // All of them start at 100 from the top and are 40 high; the third is past the box
    press(canvas(), { x: 2, y: 300 }, SHIFT);
    moveMouse(60, 120);
    expect(outlined()).toEqual([a]);
    const second = sheet().nodes()[1].x;
    moveMouse(second + 5, 120);
    expect(outlined()).toEqual([a, b]);
    release();
    press(canvas(), { x: 2, y: 300 }, SHIFT);
    release();
    expect(outlined()).toEqual([a, b]);
    pressKey('Escape');
    expect(outlined()).toEqual([]);
    click(gripOf(c));
    press(canvas(), { x: 2, y: 300 }, SHIFT);
    moveMouse(60, 120);
    expect(outlined()).toEqual([a, c]);
    pressKey('Escape');
    expect(outlined()).toEqual([c]);
    release();
    expect(outlined()).toEqual([c]);
    click(canvas());
    expect(outlined()).toEqual([]);
  });
}

/** What a drag on the empty canvas does, by the toolbar's two buttons and by the tool's setting */
export function dragMovesOrSelects(
  sheet: () => SheetOfThree,
  setting: { get(): boolean; set(moves: boolean): void }
) {
  const canvas = () => document.querySelector('[data-node-canvas-container]') as HTMLElement;
  const world = () => document.querySelector<HTMLElement>('[data-node-canvas-world]')?.style;
  const frame = () => document.querySelector('[data-node-canvas-box]') as HTMLElement;
  const button = (name: string) => screen.getByRole('button', { name });
  const pressed = () =>
    ['Move', 'Select'].filter(name => button(name).ariaPressed === 'true').join();
  /** From below `a` to over it, clear of the others */
  const dragOverA = () => {
    press(canvas(), { x: 2, y: 300 });
    moveMouse(60, 120);
  };

  describe('Move and Select', () => {
    beforeEach(() => act(() => setting.set(true)));
    afterEach(() => act(() => setting.set(true)));

    it('are the setting, whichever changes it; the one in use changes nothing', () => {
      expect(button('Move').parentElement).toHaveAccessibleName('Drag on the sheet');
      expect(pressed()).toBe('Move');
      fireEvent.click(button('Select'));
      expect(setting.get()).toBe(false);
      expect(pressed()).toBe('Select');
      fireEvent.click(button('Select'));
      expect(setting.get()).toBe(false);
      act(() => setting.set(true));
      expect(pressed()).toBe('Move');
      fireEvent.click(button('Move'));
      expect(setting.get()).toBe(true);
    });

    it('in Move a plain drag pans, draws no box and clears the selection', () => {
      const drawn = world()?.transform;
      click(gripOf(sheet().c));
      dragOverA();
      expect(frame()).not.toBeVisible();
      expect(world()?.transform).not.toBe(drawn);
      release();
      expect(sheet().selected()).toEqual([]);
    });

    it('in Select it draws a box that selects anew, and with Shift adds', () => {
      const { a, b, c } = sheet();
      act(() => setting.set(false));
      const drawn = world()?.transform;
      for (const first of [undefined, c]) {
        if (first) click(gripOf(first));
        dragOverA();
        expect(frame()).toBeVisible();
        expect(sheet().selected()).toEqual([a]);
        release();
        expect(sheet().selected()).toEqual([a]);
      }
      click(gripOf(b));
      press(canvas(), { x: 2, y: 300 }, { shiftKey: true });
      moveMouse(60, 120);
      release();
      expect(sheet().selected()).toEqual([b, a]);
      expect(world()?.transform).toBe(drawn);
    });

    it('in Select Escape brings back what was selected before the press; a click clears it', () => {
      const { b, c } = sheet();
      act(() => setting.set(false));
      click(gripOf(b));
      click(gripOf(c), { shiftKey: true });
      for (const drawn of [true, false]) {
        press(canvas(), { x: 2, y: 300 });
        expect(sheet().selected()).toEqual([]);
        if (drawn) moveMouse(60, 120);
        expect(!frame().hidden).toBe(drawn);
        pressKey('Escape');
        expect(frame()).not.toBeVisible();
        expect(sheet().selected()).toEqual([b, c]);
        moveMouse(70, 130);
        release();
        expect(sheet().selected()).toEqual([b, c]);
      }
      press(canvas(), { x: 2, y: 300 });
      moveMouse(4, 301);
      release();
      expect(sheet().selected()).toEqual([]);
      // A box that starts from nothing goes back to nothing, whatever an earlier press cleared
      dragOverA();
      pressKey('Escape');
      release();
      expect(sheet().selected()).toEqual([]);
    });
  });
}

const theBar = () => document.querySelector<HTMLElement>('[data-selection-bar] [role="group"]');
export const barButton = (id: string) =>
  document.querySelector(
    `[data-selection-bar] [data-selection-action="${id}"]`
  ) as HTMLButtonElement;
export function pressBar(id: string) {
  click(barButton(id));
  fireEvent.click(barButton(id));
}

export function barOfSeveral(sheet: () => SheetOfThree, words: readonly string[]) {
  const SHIFT = { shiftKey: true };
  const selected = () => [...sheet().selected()].sort();
  const ids = () =>
    sheet()
      .nodes()
      .map(node => node.id);
  const selectTwo = () => {
    click(gripOf(sheet().a));
    click(gripOf(sheet().b), SHIFT);
  };

  describe('the selected nodes’ bar', () => {
    it('is there for two and more, with their count, and not for one', () => {
      expect(theBar()).toBeNull();
      click(gripOf(sheet().a));
      expect(theBar()).toBeNull();
      click(gripOf(sheet().b), SHIFT);
      expect(theBar()).toHaveTextContent('2 selected');
      const buttons = document.querySelectorAll('[data-selection-bar] button');
      expect([...buttons].map(button => button.ariaLabel)).toEqual(words);
      click(gripOf(sheet().c), SHIFT);
      expect(theBar()).toHaveTextContent('3 selected');
      pressKey('Escape');
      expect(theBar()).toBeNull();
      expect(document.querySelector('[data-selection-bar]')).toBeNull();
    });

    it('goes while the nodes, a box or a wire is dragged, and comes back', () => {
      selectTwo();
      press(gripOf(sheet().a));
      moveMouse(2, 0);
      expect(theBar()).not.toBeNull();
      moveMouse(30, 0);
      expect(theBar()).toBeNull();
      release();
      expect(theBar()).toHaveTextContent('2 selected');

      const canvas = document.querySelector('[data-node-canvas-container]') as HTMLElement;
      press(canvas, { x: 900, y: 400 }, SHIFT);
      moveMouse(950, 450);
      expect(theBar()).toBeNull();
      release();
      expect(theBar()).toHaveTextContent('2 selected');

      const port = nodeElement(sheet().c).querySelector('[data-point-id] > *') as HTMLElement;
      press(port, { x: 0, y: 0 }, SHIFT);
      expect(sheet().selected()).toHaveLength(3);
      expect(theBar()).toBeNull();
      release();
      expect(theBar()).toHaveTextContent('3 selected');
    });

    it('a press on it leaves the selection and its keys as they are', () => {
      selectTwo();
      const world = document.querySelector('[data-node-canvas-world]') as HTMLElement;
      const drawn = world.style.transform;
      press(theBar() as HTMLElement);
      moveMouse(60, 0);
      release();
      expect(sheet().selected()).toHaveLength(2);
      expect(world.style.transform).toBe(drawn);
      // What the press would focus stays without the focus
      expect(fireEvent.mouseDown(barButton('delete'))).toBe(false);
      pressKey('Delete');
      expect(ids()).toEqual([sheet().c]);
    });

    it('a press on it doesn’t make Delete the sheet’s when it wasn’t', () => {
      selectTwo();
      const outside = document.querySelector('main button') as HTMLElement;
      fireEvent.pointerDown(outside);
      fireEvent.pointerUp(outside);
      click(theBar() as HTMLElement);
      pressKey('Delete');
      expect(ids()).toHaveLength(3);
    });

    it('its buttons are the keys’ too: Space is theirs, and Delete does nothing there', () => {
      selectTwo();
      act(() => barButton('clear').focus());
      fireEvent.pointerOver(document.querySelector('[data-node-canvas-container]') as Element);
      // The browser presses a button with Space unless its key was taken
      expect(pressKey(' ', { code: 'Space' })).toBe(true);
      pressKey('Delete');
      expect(ids()).toHaveLength(3);
      pressKey('Escape');
      expect(sheet().selected()).toEqual([]);
    });

    it('Space pans on its Delete too, so it never takes the nodes away', () => {
      selectTwo();
      act(() => barButton('delete').focus());
      fireEvent.pointerOver(document.querySelector('[data-node-canvas-container]') as Element);
      expect(pressKey(' ', { code: 'Space' })).toBe(false);
      fireEvent.keyUp(window, { key: ' ', code: 'Space' });
      expect(ids()).toHaveLength(3);
      expect(selected()).toHaveLength(2);
    });

    it('Delete takes the selected nodes away in one step, and × lets them go', () => {
      selectTwo();
      pressBar('delete');
      expect(ids()).toEqual([sheet().c]);
      sheet().history('undo');
      expect(ids()).toHaveLength(3);
      selectTwo();
      pressBar('clear');
      expect(selected()).toEqual([]);
      expect(ids()).toHaveLength(3);
      pressKey('Delete');
      expect(ids()).toHaveLength(3);
    });
  });
}
