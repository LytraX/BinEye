/**
 * The reroute dot's own interactions (task 160 fix 1), mounted against the real `NodeShell`:
 * a press on its body *moves* it; a plain press does not open its menu, a right-click does; and
 * a press inside the menu stops at the menu — the action runs once, the menu closes, and the
 * shell's own press handler never fires. That last point is the fixed contract: before it, the
 * menu (an inline Popper, inside the shell's DOM) leaked the press to the shell, which selected
 * and re-anchored the menu under the finger before the `click` — and every item was dead.
 * jsdom does no hit-testing, so the test asserts the contract itself (no press reaches the
 * shell) rather than the jump the browser made of it; the Chrome proofs cover the browser.
 */
import { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { i18n } from '@i18n';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { JunctionDot } from './junction-node';

void i18n;

function setup() {
  const onDragStart = jest.fn();
  const onClick = jest.fn();
  const turn = jest.fn();
  const setSide = jest.fn();
  const onDelete = jest.fn();
  const props: ComponentProps<typeof JunctionDot> = {
    node: { id: 'd1', x: 40, y: 24, sideIn: 'left', sideOut: 'right' },
    onDragStart,
    onConnectionMouseDown: jest.fn(),
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set<string>(),
    menu: { turn, setSide },
    onDelete,
    deleteLabel: 'Delete reroute',
    onClick,
  };
  const utils = render(
    <NodeCanvasEngineProvider>
      <JunctionDot {...props} />
    </NodeCanvasEngineProvider>
  );
  const dot = utils.container.querySelector('[data-junction]') as HTMLElement;
  return { ...utils, dot, onDragStart, onClick, turn, setSide, onDelete };
}

/** A menu item's full press, as a hand makes it: down, up, click — all on the item */
function pressItem(name: string | RegExp) {
  const item = screen.getByText(name);
  fireEvent.mouseDown(item);
  fireEvent.mouseUp(item);
  fireEvent.click(item);
}

describe('the junction dot inside its NodeShell (task 160 fix 1)', () => {
  it('a press on the dot body starts a move, and does not open the menu', () => {
    const { dot, onDragStart } = setup();
    fireEvent.mouseDown(dot, { button: 0 });
    expect(onDragStart).toHaveBeenCalledTimes(1);
    expect(onDragStart.mock.calls[0][1]).toBe('d1');
    expect(screen.queryByText('Turn a quarter')).toBeNull();
  });

  it('a right-click opens the menu; the plain press does not', () => {
    const { dot } = setup();
    fireEvent.mouseDown(dot, { button: 0 });
    expect(screen.queryByText('Turn a quarter')).toBeNull();
    fireEvent.contextMenu(dot);
    expect(screen.getByText('Turn a quarter')).toBeInTheDocument();
    expect(screen.getByText('Input side')).toBeInTheDocument();
    expect(screen.getByText('Delete reroute')).toBeInTheDocument();
  });

  it('pressing a menu item stops at the menu: the action runs once, the menu closes, and the shell’s press handler never fires', () => {
    const { dot, onClick, turn } = setup();
    fireEvent.contextMenu(dot);
    onClick.mockClear(); // whatever the opening press did, the item press may not repeat it
    pressItem('Turn a quarter');
    expect(turn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Turn a quarter')).toBeNull(); // the menu is closed
    // The contract the fix draws: a press inside the menu is not a press on the node under it.
    // Before it, this call came (the shell selected and re-anchored the menu — and the item,
    // moving out from under the pointer, never got its click)
    expect(onClick).not.toHaveBeenCalled();
  });

  it('the side submenu ticks the side it is with an SVG check, in a column every item of the group holds', () => {
    const { dot } = setup();
    fireEvent.contextMenu(dot);
    fireEvent.mouseOver(screen.getByText('Input side')); // the submenu opens on hover, as in the browser
    // The submenu's own div: the parent of its four rows. (The root menu shows the sides' words
    // as details too, so the rows are read here, inside the submenu, not from the document.)
    const submenu = screen.getByText('Top').parentElement?.parentElement as HTMLElement;
    const rows = Array.from(submenu.children) as HTMLElement[];
    expect(rows).toHaveLength(4);
    const rowFor = (label: string) => rows.find(r => r.textContent === label) as HTMLElement;
    // sides.in is 'left': Left is ticked with the SVG check, the rest hold an empty column so
    // the four labels line up — ticked or not, every label stands after the column
    expect(rowFor('Left').children[0].querySelector('svg')).not.toBeNull();
    for (const side of ['Top', 'Right', 'Bottom']) {
      const tick = rowFor(side).children[0];
      expect(tick.tagName).toBe('SPAN');
      expect(tick.querySelector('svg')).toBeNull();
    }
    expect(rowFor('Left').children[1].textContent).toBe('Left');
    expect(rowFor('Top').children[1].textContent).toBe('Top');
  });
});
