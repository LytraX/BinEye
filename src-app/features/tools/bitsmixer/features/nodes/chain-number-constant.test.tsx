/**
 * A Chain input's number value in its field: every integer form the format takes is shown as the
 * integer it is, at its full width and with its sign, and goes back unchanged when the field gives
 * the same number; only a real float takes the float field.
 */
import '@i18n';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';
import { inputDefault } from '@shared/tools/bitsmixer/projection';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { NumberConstant } from './chain-number-constant';

type Constant = NonNullable<ChainInputNodeDoc['default']>;

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  // The bit strip draws on a canvas jsdom doesn't have
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

const view = (container: HTMLElement) =>
  container.firstElementChild?.firstElementChild as HTMLElement;

/** Opens the field, types `text` (or leaves what it shows), and commits it with Enter */
function typeIn(container: HTMLElement, text?: string): string {
  fireEvent.click(view(container));
  const editor = container.querySelector('textarea') as HTMLTextAreaElement;
  act(() => editor.focus());
  const shown = editor.value;
  if (text !== undefined) fireEvent.change(editor, { target: { value: text } });
  fireEvent.keyDown(editor, { key: 'Enter' });
  return shown;
}

const big = (n: bigint) => n.toString();
const hex1024 = '0x' + 'f'.repeat(256);

describe('a number constant’s field', () => {
  it.each([
    ['340282366920938463463374607431768211455', '340282366920938463463374607431768211455'],
    ['-170141183460469231731687303715884105728', '-170141183460469231731687303715884105728'],
    ['-0x123456789abcdef', '-0x123456789abcdef'],
  ])('discloses the exact integer %s', (value, expected) => {
    const scroll = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(200);
    try {
      render(<NumberConstant value={{ form: 'number', value }} width={150} onCommit={jest.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'View full value' }));
      expect(screen.getByRole('dialog')).toHaveTextContent(expected);
    } finally {
      scroll.mockRestore();
    }
  });

  it.each<[string, string, string, string, number]>([
    ['0x1F', '0x1F', 'number', '1F', 16],
    ['-0x10', '-0x10', 'number', '-10', 16],
    ['+5', '+5', 'number', '5', 10],
    ['0b101', '0b101', 'number', '101', 2],
    ['-0o7', '-0o7', 'number', '-7', 8],
    ['1F in the hex form', '1F', 'hex', '1F', 16],
    ['2^64', big(2n ** 64n), 'number', big(2n ** 64n), 10],
    ['-2^1023', '-' + big(2n ** 1023n), 'number', '-' + big(2n ** 1023n), 10],
    ['a 1024-bit hex value', hex1024, 'number', 'F'.repeat(256), 16],
  ])(
    'shows %s as the integer it is, and gives it back unchanged',
    (_, stored, form, text, base) => {
      const onCommit = jest.fn();
      const { container } = render(
        <NumberConstant
          value={{ form, value: stored } as Constant}
          width={248}
          onCommit={onCommit}
        />
      );
      const words = container.textContent ?? '';
      expect(words).toContain('Auto width');
      expect(words).toContain(`BASE ${base}`);
      expect(words).not.toMatch(/signed/i);
      expect(words).not.toContain('FLOAT');
      expect(typeIn(container).toUpperCase()).toBe(text.toUpperCase());
      expect(onCommit).not.toHaveBeenCalled();
    }
  );

  it('commits a new value in the base shown, its sign apart from its digits', () => {
    const onCommit = jest.fn();
    const { container } = render(
      <NumberConstant value={{ form: 'number', value: '0x1F' }} width={248} onCommit={onCommit} />
    );
    typeIn(container, '20');
    expect(onCommit).toHaveBeenCalledWith({
      form: 'number',
      value: '0x20',
      numberReading: { bits: 8, signed: false },
    });
  });

  it.each([
    ['1700000000', 1700000000n, 32, false],
    ['-1', -1n, 8, true],
    ['0xFFFFFFFFFFFFFFFF', 0xffffffffffffffffn, 64, false],
    [(2n ** 100n).toString(), 2n ** 100n, 128, false],
    [(2n ** 1024n - 1n).toString(), 2n ** 1024n - 1n, 1024, false],
  ] as const)(
    'adapts and projects %s from a narrow stored default',
    (typed, value, bits, signed) => {
      const onCommit = jest.fn((_constant: Constant) => undefined);
      const { container } = render(
        <NumberConstant value={{ form: 'number', value: '0' }} width={248} onCommit={onCommit} />
      );
      typeIn(container, typed);
      const constant = onCommit.mock.calls[0]?.[0];
      expect(constant?.numberReading).toEqual({ bits, signed });
      const input = inputDefault({ valueType: 'number', default: constant } as ChainInputNodeDoc);
      expect(input && 'hex' in input && readNumber(Buffer.from(input.hex, 'hex'))).toMatchObject({
        kind: 'integer',
        value,
        width: bits,
        signed,
      });
    }
  );

  it('follows a value that turns negative elsewhere, never wrapping it', () => {
    const onCommit = jest.fn();
    const { container, rerender } = render(
      <NumberConstant value={{ form: 'number', value: '200' }} width={248} onCommit={onCommit} />
    );
    expect(container.textContent).toContain('Auto width');
    expect(container.textContent).not.toMatch(/signed/i);
    rerender(
      <NumberConstant value={{ form: 'number', value: '-200' }} width={248} onCommit={onCommit} />
    );
    expect(container.textContent).toContain('Auto width');
    expect(container.textContent).not.toMatch(/signed/i);
    expect(typeIn(container)).toBe('-200');
    expect(onCommit).not.toHaveBeenCalled();
    rerender(
      <NumberConstant
        value={{ form: 'number', value: big(2n ** 1023n) }}
        width={248}
        onCommit={onCommit}
      />
    );
    expect(container.textContent).toContain('Auto width');
    expect(container.textContent).not.toMatch(/signed/i);
    expect(typeIn(container)).toBe(big(2n ** 1023n));
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('chooses a width, keeps it through an edit and sign change, then returns to Auto', () => {
    const onCommit = jest.fn();
    function EditableDefault() {
      const [value, setValue] = useState<Constant>({ form: 'number', value: '250' });
      return (
        <NumberConstant
          value={value}
          width={248}
          onCommit={next => {
            setValue(next);
            onCommit(next);
          }}
        />
      );
    }

    const { container } = render(<EditableDefault />);
    const widthChip = screen.getByRole('button', { name: 'Width' });
    expect(widthChip).toHaveTextContent('Auto width');
    fireEvent.click(widthChip);
    expect(screen.getByRole('menuitemcheckbox', { name: 'Auto width' })).toBeChecked();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '8 bit' }));
    expect(onCommit).toHaveBeenLastCalledWith({
      form: 'number',
      value: '250',
      numberReading: { bits: 8, signed: false, widthChosen: true },
    });

    typeIn(container, '251');
    expect(onCommit).toHaveBeenLastCalledWith({
      form: 'number',
      value: '251',
      numberReading: { bits: 8, signed: false, widthChosen: true },
    });
    fireEvent.click(screen.getByText('Unsigned', { exact: true }));
    expect(onCommit).toHaveBeenLastCalledWith({
      form: 'number',
      value: '-5',
      numberReading: { bits: 8, signed: true, widthChosen: true },
    });

    fireEvent.click(widthChip);
    expect(screen.getByRole('menuitemcheckbox', { name: '8 bit' })).toBeChecked();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Auto width' }));
    expect(onCommit).toHaveBeenLastCalledWith({
      form: 'number',
      value: '-5',
      numberReading: { bits: 8, signed: true },
    });
    expect(container.textContent).not.toMatch(/signed/i);
  });

  it('takes the float field only for a real float', () => {
    const onCommit = jest.fn();
    const { container } = render(
      <NumberConstant value={{ form: 'number', value: '1.5e3' }} width={248} onCommit={onCommit} />
    );
    expect(container.textContent).toContain('FLOAT');
    typeIn(container, '1500');
    expect(onCommit).not.toHaveBeenCalled();
    typeIn(container, '2.25');
    expect(onCommit).toHaveBeenCalledWith({ form: 'number', value: '2.25' });
  });
});
