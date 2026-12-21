/** A number's line whose word loses the sheet's focus while a text is typed in it */
import '@i18n';
import { SnackbarProvider } from 'notistack';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { commitTyped, holdsUncommitted } from '@ui/controls/uncommitted';
import type { ComponentProps } from 'react';
import { useDocumentStore } from '@/words/stores/document-store';
import { NumberInput } from './number-input';

const mockSet = jest.fn();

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

it('commits what is typed when Save’s key asks, and keeps a refused text', () => {
  useDocumentStore.setState({ setNumberWord: mockSet });
  render(
    <>
      <NumberInput {...PROPS} />
      <SnackbarProvider />
    </>
  );
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: 'x' } });
  act(() => commitTyped(field));
  expect(mockSet).not.toHaveBeenCalled();
  expect(field).toHaveValue('x');
  fireEvent.change(field, { target: { value: '78' } });
  act(() => commitTyped(field));
  expect(mockSet.mock.calls).toEqual([['na', 16, 0, 78n]]);
  expect(holdsUncommitted()).toBe(false);
});
