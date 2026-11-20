import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EditPopper } from '@ui/edit-popper';
import { useEditPopperStore } from '@ui/edit-popper/edit-popper-store';
import { shownText, TextField } from './text-field';

// The text control (task 118): one line in the edit popper, several in its text area; a value the
// check refuses stays red, its problem on hover, and isn't sent
describe('TextField', () => {
  const field = () => document.querySelector('[data-bm-text-field]') as HTMLElement;
  const confirm = (value: string) =>
    act(() => {
      const s = useEditPopperStore.getState();
      s.setValue(value);
      s.onConfirm?.(value);
    });

  it('draws line breaks and tabs, and edits on one line', () => {
    const onChange = jest.fn();
    render(
      <>
        <TextField value={'a\tb'} label="Separator" onChange={onChange} />
        <EditPopper />
      </>
    );
    expect(field().textContent).toContain('a→b');
    fireEvent.click(field());
    expect(useEditPopperStore.getState().multiline).toBe(false);
    confirm('x');
    expect(onChange).toHaveBeenCalledWith('x');
  });

  it('the Lines chip edits in a text area: Enter breaks a line, Ctrl+Enter keeps it', () => {
    const onChange = jest.fn();
    render(
      <>
        <TextField value="one" label="Separator" onChange={onChange} />
        <EditPopper />
      </>
    );
    fireEvent.click(screen.getByText('Lines'));
    expect(useEditPopperStore.getState().multiline).toBe(true);
    const area = document.querySelector('textarea') as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'one\ntwo' } });
    fireEvent.keyDown(area, { key: 'Enter' });
    expect(useEditPopperStore.getState().open).toBe(true);
    fireEvent.keyDown(area, { key: 'Enter', ctrlKey: true });
    expect(onChange).toHaveBeenCalledWith('one\ntwo');
    expect(useEditPopperStore.getState().open).toBe(false);
  });

  it("keeps a value the check refuses, red, and doesn't send it", () => {
    const onChange = jest.fn();
    render(
      <TextField
        value="ABCD"
        label="Custom alphabet"
        check={v => (v.length === 4 ? null : `${v.length} characters; it needs 4`)}
        onChange={onChange}
      />
    );
    fireEvent.click(field());
    confirm('ABC');
    expect(onChange).not.toHaveBeenCalled();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field().textContent).toContain('ABC');
    fireEvent.click(field());
    confirm('WXYZ');
    expect(onChange).toHaveBeenCalledWith('WXYZ');
    expect(field()).toHaveAttribute('aria-invalid', 'false');
  });

  it('shows at most 80 characters', () => {
    expect(shownText('x'.repeat(200))).toHaveLength(80);
    expect(shownText('a\r\nb')).toBe('a⏎b');
  });
});
