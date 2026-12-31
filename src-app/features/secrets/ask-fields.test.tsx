/** A question answered by typing: what it starts with, its switch, and a problem that keeps it open */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DialogSystem } from '@shared/ui/dialog-system/dialog-system';
import { askFields } from './ask-fields';

it('takes the text and the switch as they are when the button is pressed', async () => {
  render(<DialogSystem />);
  const run = jest
    .fn()
    .mockResolvedValueOnce({ field: 'name', text: 'Not this one.' })
    .mockResolvedValue(null);
  let answer: Promise<boolean> | undefined;
  await act(async () => {
    answer = askFields<'name'>({
      title: 'A question',
      fields: [{ name: 'name', label: 'Name', text: 'FIRST' }],
      choice: { label: 'Keep it', isOn: true },
      confirm: 'Do it',
      run,
    });
    await Promise.resolve();
  });
  const press = () =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Do it' }));
      await Promise.resolve();
    });
  const box = screen.getByLabelText<HTMLTextAreaElement>('Name');
  expect(box.value).toBe('FIRST');
  const choice = screen.getByRole<HTMLInputElement>('switch', { name: 'Keep it' });
  expect(choice.checked).toBe(true);
  await press();
  expect(screen.getByRole('alert')).toHaveTextContent('Not this one.');
  expect(run).toHaveBeenLastCalledWith({ name: 'FIRST' }, true, expect.any(AbortSignal));

  fireEvent.change(box, { target: { value: 'SECOND' } });
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(choice);
  await press();
  expect(await answer).toBe(true);
  expect(run).toHaveBeenLastCalledWith({ name: 'SECOND' }, false, expect.any(AbortSignal));
});
