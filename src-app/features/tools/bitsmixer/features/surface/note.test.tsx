import { fireEvent, render, screen } from '@testing-library/react';
import { Note } from './note';

it('shows the hint and keeps the status marker when the note wraps', async () => {
  render(
    <Note tone="info" wrap>
      Chain name is required
    </Note>
  );
  const note = screen.getByText('Chain name is required').closest('[data-bm-breadcrumb-note]');
  expect(note).toHaveAttribute('data-bm-breadcrumb-note', 'info');
  if (!note) throw new Error('Missing note');
  fireEvent.mouseEnter(note);
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Chain name is required');
});
