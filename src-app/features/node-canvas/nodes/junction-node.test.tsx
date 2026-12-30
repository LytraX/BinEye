import { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation } from 'react-router';
import { i18n } from '@i18n';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { JunctionDot } from './junction-node';
import { selectionActionItem } from './selection-actions';

void i18n;

/** The address the app is at */
function Place() {
  return <output data-testid="place">{useLocation().pathname}</output>;
}

function setup() {
  const onDragStart = jest.fn();
  const onClick = jest.fn();
  const turn = jest.fn();
  const reset = jest.fn();
  const onDelete = jest.fn();
  const onAngleChange = jest.fn();
  const props: ComponentProps<typeof JunctionDot> = {
    node: { id: 'd1', x: 40, y: 24, angleIn: 180, angleOut: 0 },
    onDragStart,
    onConnectionMouseDown: jest.fn(),
    spacePressed: false,
    hoveredPointId: null,
    activePortKey: null,
    invalidPorts: new Set<string>(),
    menu: {
      turn,
      reset,
      address: id => `sheet-1/${id}`,
      selection: (_, close) => ({
        several: false,
        block: [],
        own: [selectionActionItem({ id: 'connected', label: 'Connected', run: jest.fn() }, close)],
      }),
    },
    page: '/help/en/reference/words/calculator/wiring/reroute',
    onDelete,
    onAngleChange,
    deleteLabel: 'Delete reroute',
    onClick,
  };
  const utils = render(
    <MemoryRouter initialEntries={['/tools/words']}>
      <NodeCanvasEngineProvider>
        <JunctionDot {...props} />
      </NodeCanvasEngineProvider>
      <Place />
    </MemoryRouter>
  );
  const dot = utils.container.querySelector('[data-junction]') as HTMLElement;
  return { ...utils, dot, onDragStart, onClick, turn, reset, onDelete, onAngleChange };
}

/** A menu item's full press, as a hand makes it: down, up, click — all on the item */
function pressItem(name: string | RegExp) {
  const item = screen.getByText(name);
  fireEvent.mouseDown(item);
  fireEvent.mouseUp(item);
  fireEvent.click(item);
}

describe('the junction dot inside its NodeShell', () => {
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
    expect(screen.getByText('Reset directions')).toBeInTheDocument();
    expect(screen.getByText('Delete reroute')).toBeInTheDocument();
  });

  it('pressing a menu item stops at the menu: the action runs once, the menu closes, and the shell’s press handler never fires', () => {
    const { dot, onClick, turn } = setup();
    fireEvent.contextMenu(dot);
    onClick.mockClear(); // whatever the opening press did, the item press may not repeat it
    pressItem('Turn a quarter');
    expect(turn).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Turn a quarter')).toBeNull(); // the menu is closed
    expect(onClick).not.toHaveBeenCalled();
  });

  it('invokes reset from the menu', () => {
    const { dot, reset } = setup();
    fireEvent.contextMenu(dot);
    pressItem('Reset directions');
    expect(reset).toHaveBeenCalledWith('d1');
  });

  it('its Documentation, before Delete, opens the Reroute’s page and closes the menu', () => {
    const { dot } = setup();
    fireEvent.contextMenu(dot);
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      'Turn a quarter',
      'Reset directions',
      'Connected',
      'Copy ID',
      'Documentation',
      'Delete reroute',
    ]);
    pressItem('Documentation');
    expect(screen.getByTestId('place')).toHaveTextContent(
      '/help/en/reference/words/calculator/wiring/reroute'
    );
    expect(screen.queryByRole('menuitem')).toBeNull();
  });
});

describe('a turn by the knob', () => {
  const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
  const move = (clientX: number, clientY: number, buttons = 1) =>
    fireEvent.pointerMove(document.body, { clientX, clientY, buttons });

  beforeAll(() => {
    // jsdom has none, and its plain event carries no button nor place
    window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
  });

  // Without a layout the dot's centre is at 0, 0
  function press() {
    const { dot, onAngleChange } = setup();
    const knob = dot.querySelector('[data-junction-knob="in"]') as HTMLElement;
    fireEvent.pointerDown(knob, { button: 0, buttons: 1, clientX: -30, clientY: 0 });
    return onAngleChange;
  }

  it('has a closed hand over the whole page until the release', () => {
    const onAngleChange = press();
    expect(cover()).toBeNull();
    move(0, 30);
    expect(cover()?.style.cursor).toBe('grabbing');
    fireEvent.pointerUp(document.body);
    expect(cover()).toBeNull();
    expect(onAngleChange.mock.calls).toEqual([['d1', 'in', 90]]);
  });

  it('ends at a move without the button, after a release outside the window', () => {
    const onAngleChange = press();
    move(0, 30);
    move(30, 1, 0);
    expect(cover()).toBeNull();
    expect(onAngleChange.mock.calls).toEqual([['d1', 'in', 90]]);
  });

  it('is given up as the window loses the focus', () => {
    const onAngleChange = press();
    move(0, 30);
    fireEvent.blur(window);
    expect(cover()).toBeNull();
    expect(onAngleChange).not.toHaveBeenCalled();
  });
});
