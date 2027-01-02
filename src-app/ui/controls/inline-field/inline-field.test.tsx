/** @jest-environment jsdom */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { InlineField } from './inline-field';

it('rejects line breaks in a single-line name', () => {
  const onChange = jest.fn();
  render(<InlineField label="Name" value="field" onChange={onChange} />);
  const name = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Name' });
  act(() => name.focus());
  expect(fireEvent.keyDown(name, { key: 'Enter', shiftKey: true })).toBe(false);
  expect(fireEvent.paste(name, { clipboardData: { getData: () => 'two\nlines' } })).toBe(false);
  fireEvent.change(name, { target: { value: 'two\nlines' } });
  expect(name).toHaveValue('field');
  fireEvent.keyDown(name, { key: 'Enter' });
  expect(onChange).not.toHaveBeenCalled();
});

it('allows line breaks in Text and commits with Enter', () => {
  const onChange = jest.fn();
  const { rerender } = render(<InlineField label="Value" multiline value="" onChange={onChange} />);
  const value = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Value' });
  act(() => value.focus());
  expect(fireEvent.keyDown(value, { key: 'Enter', shiftKey: true })).toBe(true);
  expect(fireEvent.paste(value, { clipboardData: { getData: () => 'two\nlines' } })).toBe(true);
  fireEvent.change(value, { target: { value: 'two\nlines' } });
  fireEvent.keyDown(value, { key: 'Enter' });
  expect(onChange).toHaveBeenCalledWith('two\nlines');
  rerender(<InlineField label="Value" multiline value={'two\nlines'} onChange={onChange} />);
  expect(screen.getByText('↵')).toBeVisible();
});

it('sends what is typed at a pause in another window too', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const inside = frame.contentDocument as Document;
  const container = inside.body.appendChild(inside.createElement('div'));
  const onChange = jest.fn();
  let pause: () => void = () => undefined;
  const { unmount } = render(
    <InlineField
      label="Value"
      value=""
      onChange={onChange}
      onTyping={(_field, send) => {
        pause = send;
      }}
    />,
    { container, baseElement: container }
  );
  const field = container.querySelector('textarea') as HTMLTextAreaElement;
  act(() => field.focus());
  fireEvent.change(field, { target: { value: 'typed' } });
  act(pause);
  expect(onChange).toHaveBeenCalledWith('typed');
  unmount();
  frame.remove();
});
