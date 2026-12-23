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
    onAngleChange: jest.fn(),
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
  return { ...utils, dot, onDragStart, onClick, turn, reset, onDelete };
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
