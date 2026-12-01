import { act, fireEvent, render, screen } from '@testing-library/react';
import { LuEllipsisVertical } from 'react-icons/lu';
import { NodeHeader } from './node-header';

it('renders actions on both sides, shows the hint, and keeps header gestures off the actions', () => {
  jest.useFakeTimers();
  try {
    const start = jest.fn();
    const double = jest.fn();
    const more = jest.fn();
    const open = jest.fn();
    render(
      <div onDoubleClick={double}>
        <NodeHeader
          nodeId="chain"
          backgroundColor="white"
          textColor="black"
          spacePressed={false}
          onDragStart={start}
          actions={{
            left: [
              {
                id: 'more',
                icon: <LuEllipsisVertical />,
                hint: 'More',
                pressed: true,
                onClick: more,
              },
            ],
            right: [{ id: 'open', text: '↗', hint: 'Open definition', onClick: open }],
          }}
        >
          Chain
        </NodeHeader>
      </div>
    );
    const menuButton = screen.getByRole('button', { name: 'More' });
    const openButton = screen.getByRole('button', { name: 'Open definition' });
    const title = screen.getByText('Chain');
    expect(menuButton.parentElement).toBe(title.previousElementSibling);
    expect(openButton.parentElement).toBe(title.nextElementSibling);
    expect(menuButton).toHaveAttribute('aria-pressed', 'true');
    fireEvent.mouseEnter(openButton);
    act(() => jest.runOnlyPendingTimers());
    expect(screen.getByRole('tooltip')).toHaveTextContent('Open definition');
    for (const action of [menuButton, openButton]) {
      fireEvent.mouseDown(action);
      fireEvent.doubleClick(action);
      fireEvent.click(action);
    }
    expect(start).not.toHaveBeenCalled();
    expect(double).not.toHaveBeenCalled();
    expect(more).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(title);
    expect(start).toHaveBeenCalledWith(expect.anything(), 'chain');
    fireEvent.doubleClick(title);
    expect(double).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});
