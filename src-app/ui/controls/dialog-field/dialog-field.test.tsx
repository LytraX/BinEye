import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { DialogField } from './dialog-field';

it('gives no copy of what the dots stand for, until the eye shows it', () => {
  render(
    <DialogField label="Value" value="blue" isSecret onChange={jest.fn()} onEnter={jest.fn()} />
  );
  const box = screen.getByLabelText('Value');
  for (const event of [fireEvent.copy, fireEvent.cut, fireEvent.dragStart])
    expect(event(box)).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Show what is typed' }));
  expect(fireEvent.copy(box)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Hide what is typed' }));
  expect(fireEvent.copy(box)).toBe(false);
});

it('has one line, where Enter is the dialog’s button', () => {
  const change = jest.fn();
  const enter = jest.fn();
  render(<DialogField label="Name" value="" onChange={change} onEnter={enter} />);
  const box = screen.getByLabelText('Name');
  fireEvent.change(box, { target: { value: 'a\nb' } });
  expect(change).toHaveBeenLastCalledWith('ab');
  expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false);
  expect(enter).toHaveBeenCalledTimes(1);
});
