import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { CompactNumberInput } from './compact-number-input';
import type { TextProblem } from '@shared/utils/integer/read-integer';

// Every integer field reads 0x, 0b and 0o after its own forms; a prefix sets the
// owner's base, so what was typed stays as typed; a prefix that isn't read is refused in words
describe('CompactNumberInput prefixes', () => {
  const root = () => document.querySelector('[data-testid=host]') as HTMLElement;
  const view = () => root().firstElementChild?.firstElementChild as HTMLElement;
  const editor = () => root().querySelector('textarea') as HTMLTextAreaElement;
  const problem = () =>
    root().querySelector('[data-size-problem]')?.getAttribute('data-size-problem');

  function Owner({
    start = 0n,
    startBase = 10,
    signed = false,
    sizes = false,
    keepsBase = true,
    onChange,
    onBase,
    onProblem,
  }: {
    start?: bigint;
    startBase?: number;
    signed?: boolean;
    sizes?: boolean;
    keepsBase?: boolean;
    onChange: (n: bigint) => void;
    onBase?: (b: number) => void;
    onProblem?: (p: TextProblem | null) => void;
  }) {
    const [value, setValue] = useState(start);
    const [base, setBase] = useState(startBase);
    return (
      <div data-testid="host">
        <CompactNumberInput
          type="integer"
          base={base}
          intValue={value}
          signed={signed}
          showBits={false}
          showBase
          showSign={signed}
          noWrap
          fixedWidth={168}
          sizeUnits={sizes}
          onTextProblem={onProblem}
          onBaseChange={
            keepsBase
              ? b => {
                  setBase(b);
                  onBase?.(b);
                }
              : undefined
          }
          onChange={(v, meta) => {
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
  const chip = () => root().textContent ?? '';

  it.each([
    ['0x1F', 31n, 16, '1F'],
    ['0X1f', 31n, 16, '1F'],
    ['0b1010', 10n, 2, '1010'],
    ['0o17', 15n, 8, '17'],
    ['0xFFFF_FFFF', 0xffffffffn, 16, 'FFFFFFFF'],
  ])('reads %s in a decimal field and turns its base chip', (text, value, base, shown) => {
    const onChange = jest.fn();
    const onBase = jest.fn();
    render(<Owner onChange={onChange} onBase={onBase} />);
    typeIn(text);
    expect(onChange).toHaveBeenLastCalledWith(value);
    expect(onBase).toHaveBeenLastCalledWith(base);
    expect(chip()).toContain(`BASE ${base}`);
    expect(view().textContent?.toUpperCase()).toContain(shown);
  });

  it('reads 0xFFFFFFFFFFFFFFFF exactly, past 2^53', () => {
    const onChange = jest.fn();
    render(<Owner onChange={onChange} />);
    typeIn('0xFFFFFFFFFFFFFFFF');
    expect(onChange).toHaveBeenLastCalledWith(2n ** 64n - 1n);
    expect(chip()).toContain('BASE 16');
  });

  it('reads -0x10 where negatives are taken, and refuses it where they aren’t', () => {
    const onChange = jest.fn();
    const { unmount } = render(<Owner signed onChange={onChange} />);
    typeIn('-0x10');
    expect(onChange).toHaveBeenLastCalledWith(-16n);
    unmount();
    const unsigned = jest.fn();
    render(<Owner onChange={unsigned} />);
    typeIn('-0x10');
    expect(unsigned).not.toHaveBeenCalled();
  });

  it('keeps the field’s own forms first: 0b12 in a hex field is 0xB12', () => {
    const onChange = jest.fn();
    const onBase = jest.fn();
    render(<Owner startBase={16} onChange={onChange} onBase={onBase} />);
    typeIn('0b12');
    expect(onChange).toHaveBeenLastCalledWith(0xb12n);
    expect(onBase).not.toHaveBeenCalled();
    typeIn('0x1F');
    expect(onChange).toHaveBeenLastCalledWith(31n);
    expect(onBase).not.toHaveBeenCalled();
  });

  it('reads 1_000 in a decimal field', () => {
    const onChange = jest.fn();
    render(<Owner onChange={onChange} />);
    typeIn('1_000');
    expect(onChange).toHaveBeenLastCalledWith(1000n);
  });

  it('reads a prefix in a field whose owner keeps no base, shown in that base', () => {
    const onChange = jest.fn();
    render(<Owner keepsBase={false} onChange={onChange} />);
    typeIn('0x1F');
    expect(onChange).toHaveBeenLastCalledWith(31n);
    expect(view().textContent).toBe('31');
  });

  it('refuses 0x1G, 0x and 0x10 MiB in words, and keeps the value', () => {
    const onChange = jest.fn();
    const onProblem = jest.fn();
    render(<Owner start={7n} sizes onChange={onChange} onProblem={onProblem} />);
    typeIn('0x1G');
    expect(onChange).not.toHaveBeenCalled();
    expect(problem()).toBe('prefixDigits');
    expect(chip()).toContain('not hex');
    expect(onProblem).toHaveBeenLastCalledWith({
      kind: 'prefixDigits',
      text: '0x1G',
      base: 16,
      found: 'G',
    });
    fireEvent.change(editor(), { target: { value: '0x' } });
    expect(problem()).toBe('prefixEmpty');
    expect(onProblem).toHaveBeenLastCalledWith({ kind: 'prefixEmpty', text: '0x', base: 16 });
    fireEvent.change(editor(), { target: { value: '0x10 MiB' } });
    expect(problem()).toBe('prefixUnit');
    expect(onProblem).toHaveBeenLastCalledWith({ kind: 'prefixUnit', text: '0x10 MiB', base: 16 });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(onProblem).toHaveBeenLastCalledWith(null);
    expect(view().textContent).toBe('7');
  });

  it('turns a base a prefix set back to decimal from the chip', () => {
    const onBase = jest.fn();
    render(<Owner onChange={jest.fn()} onBase={onBase} />);
    typeIn('0b1010');
    expect(onBase).toHaveBeenLastCalledWith(2);
    const baseChip = [...root().querySelectorAll('span')].find(e => e.textContent === 'BASE 2');
    fireEvent.click(baseChip as HTMLElement);
    expect(onBase).toHaveBeenLastCalledWith(10);
    expect(view().textContent).toBe('10');
  });
});
