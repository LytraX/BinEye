import { act, fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { HINT_DELAY_MS } from '@ui/controls/hint-tooltip';
import { CanvasDragToggle } from './canvas-drag-toggle';

afterEach(() => jest.useRealTimers());

it.each([
  ['Move', 'Drag the sheet to move it\nShift and a drag select nodes'],
  ['Select', 'Drag over nodes to select them\nSpace and a drag move the sheet'],
])('%s says in its hover what a drag does, and the other with which key', (name, text) => {
  jest.useFakeTimers();
  render(<CanvasDragToggle pans onPansChange={() => undefined} />);
  fireEvent.mouseEnter(screen.getByRole('button', { name }));
  act(() => jest.advanceTimersByTime(HINT_DELAY_MS + 1));
  expect(screen.getByRole('tooltip').textContent).toBe(text);
});

it('writes nothing when the one in use is pressed', () => {
  const onPansChange = jest.fn();
  render(<CanvasDragToggle pans={false} onPansChange={onPansChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'Select' }));
  expect(onPansChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Move' }));
  expect(onPansChange.mock.calls).toEqual([[true]]);
});
