/** A number's line whose word loses the sheet's focus while a text is typed in it */
import '@i18n';
import { SnackbarProvider } from 'notistack';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DOCUMENT_UNDO } from '@ui/controls/document-undo';
import { commitTyped, holdsUncommitted } from '@ui/controls/uncommitted';
import type { ComponentProps } from 'react';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import { useDocumentStore } from '@/words/stores/document-store';
import { ColorInput } from '../colornum/color-input';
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

it('takes the stored value’s own text for one that isn’t typed', () => {
  const { rerender } = render(<NumberInput {...PROPS} intValue={20n} />);
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: '7' } });
  expect(field).not.toHaveAttribute(DOCUMENT_UNDO);
  fireEvent.change(field, { target: { value: '20' } });
  expect(field).toHaveAttribute(DOCUMENT_UNDO);
  expect(holdsUncommitted()).toBe(false);
  rerender(<NumberInput {...PROPS} intValue={4n} />);
  expect(field).toHaveValue('4');
  expect(holdsUncommitted()).toBe(false);
});

it('a colour’s own text isn’t typed either: an undo shows the colour before it', () => {
  const props = { sheetId: 'na' as SheetId, index: 0, hasAlpha: false };
  const { rerender } = render(<ColorInput {...props} value="#0000ff" />);
  const field = screen.getByRole('textbox');
  fireEvent.change(field, { target: { value: '#0000f' } });
  expect(field).not.toHaveAttribute(DOCUMENT_UNDO);
  fireEvent.change(field, { target: { value: '#0000ff' } });
  expect(field).toHaveAttribute(DOCUMENT_UNDO);
  rerender(<ColorInput {...props} value="#ff0000" />);
  expect(field).toHaveValue('#ff0000');
  const setNumberColor = jest.fn();
  useDocumentStore.setState({ setNumberColor });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(setNumberColor).not.toHaveBeenCalled();
  expect(holdsUncommitted()).toBe(false);
});
