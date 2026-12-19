/** A number's line whose word loses the sheet's focus while a text is typed in it */
import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { holdsUncommitted } from '@ui/controls/uncommitted';
import type { ComponentProps } from 'react';
import { NumberInput } from './number-input';

const PROPS = {
  ...{ sheetId: 'na', type: 'integer', index: 0, block: 0, bits: 16, base: 10 },
  ...{ intValue: 7n, signed: false, focused: true, useCase: 'main' },
} as unknown as ComponentProps<typeof NumberInput>;

it('holds an agent back while it is typed in, not after a press on another word', () => {
  const { rerender } = render(<NumberInput {...PROPS} />);
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: '78' } });
  expect(holdsUncommitted()).toBe(true);
  rerender(<NumberInput {...PROPS} focused={false} />);
  fireEvent.blur(field);
  expect(holdsUncommitted()).toBe(false);
  expect(field).toHaveValue('7');
});
