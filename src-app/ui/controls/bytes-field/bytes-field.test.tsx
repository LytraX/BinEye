import '@i18n';
import { fireEvent, render } from '@testing-library/react';
import { BytesField } from './bytes-field';

// The bytes field, edited in place in the edge (task 118 fix 1): in its form (hex or text), the
// form and length chips on the edge; hex that isn't whole bytes is red as it's typed, not sent
describe('BytesField', () => {
  const frame = () => document.querySelector('[data-bm-bytes-field]') as HTMLElement;
  const view = () => frame().querySelector('[role=button]') as HTMLElement;
  const editor = () => frame().querySelector('textarea');
  const length = () => document.querySelector('[data-bm-bytes-length]') as HTMLElement;
  const KEY = '000102030405060708090a0b0c0d0e0f';
  const props = {
    label: 'Key',
    constraint: [16, 24, 32],
    onFormChange: jest.fn(),
  };

  it('edits hex in place: grouped, Enter sends whole bytes', () => {
    const onChange = jest.fn();
    render(<BytesField {...props} hex={KEY} form="hex" onChange={onChange} />);
    expect(view().textContent).toBe('00010203 04050607 08090a0b 0c0d0e0f');
    expect(length().textContent).toBe('16 B');
    fireEvent.click(view());
    expect(editor()?.value).toBe('00010203 04050607 08090a0b 0c0d0e0f');
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'ff ee dd' } });
    // The length chip follows what's typed; 3 bytes isn't a key's length
    expect(length().textContent).toBe('3 B');
    expect(length()).toHaveAttribute('data-invalid', 'true');
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('ffeedd');
  });

  it('refuses hex that isn’t whole bytes: red at once, not sent', () => {
    const onChange = jest.fn();
    render(<BytesField {...props} hex={KEY} form="hex" onChange={onChange} />);
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'abc' } });
    expect(editor()).toHaveAttribute('aria-invalid', 'true');
    fireEvent.blur(editor() as HTMLTextAreaElement);
    expect(onChange).not.toHaveBeenCalled();
    expect(view()).toHaveAttribute('aria-invalid', 'true');
    // Escape on the next edit: the value is back
    fireEvent.click(view());
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Escape' });
    expect(view().textContent).toBe('00010203 04050607 08090a0b 0c0d0e0f');
  });

  it('edits text in place, as UTF-8', () => {
    const onChange = jest.fn();
    render(<BytesField {...props} hex="" form="text" onChange={onChange} />);
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'YELLOW SUBMARINE' } });
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('59454c4c4f57205355424d4152494e45');
  });

  it('HEX and TEXT are chips on the edge, the chosen one lit', () => {
    const onFormChange = jest.fn();
    render(
      <BytesField
        {...props}
        onFormChange={onFormChange}
        hex={KEY}
        form="hex"
        onChange={jest.fn()}
      />
    );
    const hex = document.querySelector('[data-bm-bytes-form=hex]') as HTMLElement;
    const text = document.querySelector('[data-bm-bytes-form=text]') as HTMLElement;
    expect(hex).toHaveAttribute('aria-pressed', 'true');
    expect(text).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(text);
    expect(onFormChange).toHaveBeenCalledWith('text');
  });

  it('a wired value is shown, not editable', () => {
    render(
      <BytesField {...props} hex={KEY} form="hex" wired={{ size: 16 }} onChange={jest.fn()} />
    );
    fireEvent.click(view());
    expect(editor()).toBeNull();
  });
});
