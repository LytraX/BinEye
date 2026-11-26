import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { CompactNumberInput } from './compact-number-input';

// Task 144: the compact number input's `sizeUnits` (BitsMixer's byte parameters): a size typed
// with a unit is its bytes, the pill names the value's largest exact IEC unit, and a text that
// isn't a size is refused, its reason told to the owner. Without the prop, nothing of it
describe('CompactNumberInput sizes', () => {
  const root = () => document.querySelector('[data-testid=host]') as HTMLElement;
  /** The input's container's first child: the view at rest */
  const view = () => root().firstElementChild?.firstElementChild as HTMLElement;
  const editor = () => root().querySelector('textarea') as HTMLTextAreaElement;
  const hint = () => root().querySelector('[data-size-hint]')?.getAttribute('data-size-hint');
  const problem = () =>
    root().querySelector('[data-size-problem]')?.getAttribute('data-size-problem');

  function Owner({
    start,
    sizes = true,
    signed = false,
    onChange,
    onProblem,
  }: {
    start: bigint;
    sizes?: boolean;
    signed?: boolean;
    onChange: (n: bigint) => void;
    onProblem?: (p: { kind: string; text: string } | null) => void;
  }) {
    const [value, setValue] = useState(start);
    return (
      <div data-testid="host">
        <CompactNumberInput
          type="integer"
          base={10}
          intValue={value}
          signed={signed}
          showBits={false}
          showBase
          showSign={signed}
          noWrap
          fixedWidth={168}
          sizeUnits={sizes}
          onSizeProblem={onProblem}
          onChange={(v, meta) => {
            // The owner's reading of a pattern: signed at its width
            const n =
              meta?.signed && v >> BigInt(meta.bits - 1) ? v - (1n << BigInt(meta.bits)) : v;
            setValue(n);
            onChange(n);
          }}
        />
      </div>
    );
  }
  const typeIn = (text: string, enter = true) => {
    fireEvent.click(view());
    act(() => {
      editor().focus();
    });
    fireEvent.change(editor(), { target: { value: text } });
    if (enter) fireEvent.keyDown(editor(), { key: 'Enter' });
  };

  it('reads 1 GiB as 1073741824, and names it in the pill', () => {
    const onChange = jest.fn();
    render(<Owner start={0n} onChange={onChange} />);
    typeIn('1 GiB');
    expect(onChange).toHaveBeenLastCalledWith(1073741824n);
    expect(view().textContent).toBe('1073741824');
    expect(hint()).toBe('1 GiB');
  });

  it('reads -2 KiB where negatives are taken, and plain -20 with nothing beside it', () => {
    const onChange = jest.fn();
    render(<Owner start={0n} signed onChange={onChange} />);
    typeIn('-2 KiB');
    expect(onChange).toHaveBeenLastCalledWith(-2048n);
    expect(hint()).toBe('-2 KiB');
    typeIn('-20');
    expect(onChange).toHaveBeenLastCalledWith(-20n);
    expect(hint()).toBeUndefined();
  });

  it('shows the typed text’s unit while it’s typed', () => {
    render(<Owner start={0n} onChange={jest.fn()} />);
    typeIn('1.5 MiB', false);
    expect(hint()).toBe('1,536 KiB');
  });

  it('refuses 1.3 KiB and 1 G in words, and keeps the value', () => {
    const onChange = jest.fn();
    const onProblem = jest.fn();
    render(<Owner start={4096n} onChange={onChange} onProblem={onProblem} />);
    typeIn('1.3 KiB');
    expect(onChange).not.toHaveBeenCalled();
    expect(problem()).toBe('notWhole');
    expect(root().textContent).toContain('not whole bytes');
    expect(onProblem).toHaveBeenLastCalledWith({ kind: 'notWhole', text: '1.3 KiB' });
    fireEvent.change(editor(), { target: { value: '1 G' } });
    expect(problem()).toBe('notSize');
    expect(onProblem).toHaveBeenLastCalledWith({ kind: 'notSize', text: '1 G' });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(onProblem).toHaveBeenLastCalledWith(null);
    expect(view().textContent).toBe('4096');
    expect(hint()).toBe('4 KiB');
  });

  it('refuses a negative size where negatives aren’t taken', () => {
    const onChange = jest.fn();
    render(<Owner start={0n} onChange={onChange} />);
    typeIn('-2 KiB');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is off without the prop: no units read, no pill hint', () => {
    const onChange = jest.fn();
    render(<Owner start={1024n} sizes={false} onChange={onChange} />);
    expect(hint()).toBeUndefined();
    typeIn('1 GiB');
    expect(onChange).not.toHaveBeenCalled();
    expect(problem()).toBeUndefined();
  });
});
