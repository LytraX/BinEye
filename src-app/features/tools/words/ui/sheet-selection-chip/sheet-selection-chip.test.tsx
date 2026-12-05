/** A sheet's chip is a button named by the sheet's name */
import { render, screen } from '@testing-library/react';
import { SheetSelectionChip } from './sheet-selection-chip';

it('names its button by the sheet', () => {
  const onClick = jest.fn();
  render(<SheetSelectionChip sheet={{ id: 's1', displayName: 'Number A' }} onClick={onClick} />);
  screen.getByRole('button', { name: 'Number A' }).click();
  expect(onClick).toHaveBeenCalledTimes(1);
});
