import { fireEvent, render, screen } from '@testing-library/react';
import { NodeFold } from './node-fold';

it('puts the chevron first, exposes the expanded state and shows the summary only when closed', () => {
  const toggle = jest.fn();
  const drag = jest.fn();
  const fold = (open: boolean) => (
    <div onMouseDown={drag}>
      <NodeFold
        open={open}
        label="Default and test value"
        summary="Default · Test"
        onToggle={toggle}
      />
    </div>
  );
  const { rerender } = render(fold(false));
  const button = screen.getByRole('button', { name: /Default and test value/ });
  expect(button.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(button).toHaveTextContent('Default · Test');
  const down = button.firstElementChild?.innerHTML;
  fireEvent.mouseDown(button);
  fireEvent.click(button);
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(drag).not.toHaveBeenCalled();
  rerender(fold(true));
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(button).not.toHaveTextContent('Default · Test');
  expect(button.firstElementChild?.innerHTML).not.toBe(down);
});
