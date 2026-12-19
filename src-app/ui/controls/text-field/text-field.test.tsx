import '@i18n';
import { fireEvent, render, screen } from '@testing-library/react';
import { EdgeChip } from '../edge-frame/edge-frame';
import { shownText } from '@shared/utils/field-text';
import { TextField, valueOffset } from './text-field';

// The text control, edited in place in the edge: the same frame turns into its
// editor; Enter confirms, Escape cancels, a press outside confirms; the check runs as it's typed,
// and a value it refuses stays red, its problem on hover, and isn't sent
describe('TextField', () => {
  const frame = () => document.querySelector('[data-bm-text-field]') as HTMLElement;
  const view = () => frame().querySelector('[role=button]') as HTMLElement;
  const editor = () => frame().querySelector('textarea');
  const length = () => document.querySelector('[data-bm-text-length]') as HTMLElement;
  const fourChars = (v: string) => (v.length === 4 ? null : `${v.length} characters; it needs 4`);

  it('fills and commits the field with an edge action while an edit is pending', () => {
    const onChange = jest.fn();
    let flush: (() => void) | undefined;
    render(
      <TextField
        value="stored"
        label="Value"
        lines={false}
        onChange={onChange}
        onTyping={(_target, save) => {
          flush = save;
        }}
        edgeAction={fill => <EdgeChip onClick={() => fill('captured')}>Capture</EdgeChip>}
      />
    );
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'typing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Capture' }));
    expect(editor()?.value).toBe('captured');
    expect(onChange).toHaveBeenLastCalledWith('captured');
    flush?.();
    expect(onChange).not.toHaveBeenCalledWith('typing');
  });

  it('draws line breaks and tabs at rest, and edits in place: Enter confirms', () => {
    const onChange = jest.fn();
    render(<TextField value={'a\tb'} label="Separator" onChange={onChange} />);
    expect(view().textContent).toContain('a→b');
    fireEvent.click(view());
    // The same frame, now the editor: no popper, the editing look
    expect(editor()).not.toBeNull();
    expect(frame().contains(editor())).toBe(true);
    expect(document.activeElement).toBe(editor());
    expect(editor()?.value).toBe('a\tb');
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'x' } });
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('x');
    expect(editor()).toBeNull();
  });

  it('Escape cancels and puts the value back', () => {
    const onChange = jest.fn();
    render(<TextField value="one" label="Separator" onChange={onChange} />);
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'two' } });
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(editor()).toBeNull();
    expect(view().textContent).toBe('one');
  });

  it('a press outside (the editor losing the focus) confirms', () => {
    const onChange = jest.fn();
    render(<TextField value="one" label="Separator" onChange={onChange} />);
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'two' } });
    fireEvent.blur(editor() as HTMLTextAreaElement);
    expect(onChange).toHaveBeenCalledWith('two');
    expect(editor()).toBeNull();
  });

  it('checks as it’s typed; a refused value stays red, isn’t sent, and is a draft', () => {
    const onChange = jest.fn();
    const onDraft = jest.fn();
    render(
      <TextField
        value="ABCD"
        label="Custom alphabet"
        check={fourChars}
        lines={false}
        need={4}
        onChange={onChange}
        onDraft={onDraft}
      />
    );
    expect(length().textContent).toBe('4 / 4');
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'ABC' } });
    // Red at once, while typing; the length chip counts against the need
    expect(editor()).toHaveAttribute('aria-invalid', 'true');
    expect(length().textContent).toBe('3 / 4');
    expect(onDraft).toHaveBeenLastCalledWith('3 characters; it needs 4', 'ABC');
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(view()).toHaveAttribute('aria-invalid', 'true');
    expect(view().textContent).toBe('ABC');
    expect(onDraft).toHaveBeenLastCalledWith('3 characters; it needs 4', 'ABC');
    // Editing again starts from the draft; a right value is sent and the draft goes
    fireEvent.click(view());
    expect(editor()?.value).toBe('ABC');
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'WXYZ' } });
    expect(editor()).toHaveAttribute('aria-invalid', 'false');
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('WXYZ');
    expect(onDraft).toHaveBeenLastCalledWith(null, null);
  });

  it('starts from a draft given (its sheet shown again), until the value changes', () => {
    const onDraft = jest.fn();
    const { rerender } = render(
      <TextField
        value="ABCD"
        label="Custom alphabet"
        check={fourChars}
        lines={false}
        onChange={jest.fn()}
        onDraft={onDraft}
        initialDraft="ABC"
      />
    );
    expect(view().textContent).toBe('ABC');
    expect(view()).toHaveAttribute('aria-invalid', 'true');
    expect(onDraft).toHaveBeenLastCalledWith('3 characters; it needs 4', 'ABC');
    // Editing starts from it
    fireEvent.click(view());
    expect(editor()?.value).toBe('ABC');
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    // A new value from outside: the draft goes
    rerender(
      <TextField
        value="WXYZ"
        label="Custom alphabet"
        check={fourChars}
        lines={false}
        onChange={jest.fn()}
        onDraft={onDraft}
        initialDraft="ABC"
      />
    );
    expect(view().textContent).toBe('WXYZ');
    expect(onDraft).toHaveBeenLastCalledWith(null, null);
  });

  it('Escape drops a draft: the value is back', () => {
    const onDraft = jest.fn();
    render(
      <TextField
        value="ABCD"
        label="Custom alphabet"
        check={fourChars}
        lines={false}
        onChange={jest.fn()}
        onDraft={onDraft}
      />
    );
    fireEvent.click(view());
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'AB' } });
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(view().textContent).toBe('AB');
    fireEvent.click(view());
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Escape' });
    expect(view().textContent).toBe('ABCD');
    expect(view()).toHaveAttribute('aria-invalid', 'false');
    expect(onDraft).toHaveBeenLastCalledWith(null, null);
  });

  it('a one-line field has no Lines chip and refuses a line break: red, not sent', () => {
    const onChange = jest.fn();
    render(<TextField value="ABCD" label="Custom alphabet" lines={false} onChange={onChange} />);
    expect(screen.queryByText('Lines')).toBeNull();
    fireEvent.click(view());
    // A paste with a line break
    fireEvent.paste(editor() as HTMLTextAreaElement, {
      clipboardData: { getData: () => 'AB\nCD' },
    });
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'AB\nCD' } });
    expect(editor()).toHaveAttribute('aria-invalid', 'true');
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    expect(view()).toHaveAttribute('aria-invalid', 'true');
    expect(view().textContent).toBe('AB⏎CD');
  });

  it('the Lines chip edits in several lines: Enter breaks a line, Ctrl+Enter confirms', () => {
    const onChange = jest.fn();
    render(<TextField value="one" label="Separator" onChange={onChange} />);
    fireEvent.click(screen.getByText('Lines'));
    expect(editor()).not.toBeNull();
    expect(screen.getByText('Lines')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(editor() as HTMLTextAreaElement, { target: { value: 'one\ntwo' } });
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter' });
    expect(editor()).not.toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(editor() as HTMLTextAreaElement, { key: 'Enter', ctrlKey: true });
    expect(onChange).toHaveBeenCalledWith('one\ntwo');
    expect(editor()).toBeNull();
  });

  it('a pasted line break turns a field that may hold them to several lines', () => {
    render(<TextField value="" label="Separator" onChange={jest.fn()} />);
    fireEvent.click(view());
    fireEvent.paste(editor() as HTMLTextAreaElement, {
      clipboardData: { getData: () => 'a\nb' },
    });
    expect(screen.getByText('Lines')).toHaveAttribute('aria-pressed', 'true');
  });

  it('an empty field shows its quiet text', () => {
    render(
      <TextField
        value=""
        label="Custom alphabet"
        lines={false}
        need={58}
        placeholder="58 characters"
        onChange={jest.fn()}
      />
    );
    expect(view().textContent).toBe('58 characters');
    expect(length().textContent).toBe('0 / 58');
  });

  it('shows at most 80 characters, and maps a click in them to the value', () => {
    expect(shownText('x'.repeat(200))).toHaveLength(80);
    expect(shownText('a\r\nb')).toBe('a⏎b');
    // `a⏎b`: after the ⏎ (2) is after `\r\n` (3)
    expect(valueOffset('a\r\nb', 2)).toBe(3);
    expect(valueOffset('abc', 1)).toBe(1);
  });
});
