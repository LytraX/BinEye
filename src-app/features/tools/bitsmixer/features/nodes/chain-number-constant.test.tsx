/**
 * A Chain input's number value in its field: every integer form the format takes is shown as the
 * integer it is, at its full width and with its sign, and goes back unchanged when the field gives
 * the same number; only a real float takes the float field.
 */
import '@i18n';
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

  it.each<[string, string, string, string, number, 'Signed' | 'Unsigned', number]>([
    // what it is, stored, form, the field's text when opened, its width, its reading, its base
    ['0x1F', '0x1F', 'number', '1F', 8, 'Unsigned', 16],
    ['-0x10', '-0x10', 'number', 'F0', 8, 'Signed', 16],
    ['+5', '+5', 'number', '5', 8, 'Unsigned', 10],
    ['0b101', '0b101', 'number', '101', 8, 'Unsigned', 2],
    ['-0o7', '-0o7', 'number', '371', 8, 'Signed', 8],
    ['1F in the hex form', '1F', 'hex', '1F', 8, 'Unsigned', 16],
    ['2^64', big(2n ** 64n), 'number', big(2n ** 64n), 128, 'Unsigned', 10],
    ['-2^1023', '-' + big(2n ** 1023n), 'number', '-' + big(2n ** 1023n), 1024, 'Signed', 10],
    ['a 1024-bit hex value', hex1024, 'number', 'F'.repeat(256), 1024, 'Unsigned', 16],
  ])(
    'shows %s as the integer it is, and gives it back unchanged',
    (_, stored, form, text, bits, reading, base) => {
      const onCommit = jest.fn();
      const { container } = render(
        <NumberConstant
          value={{ form, value: stored } as Constant}
          width={248}
          onCommit={onCommit}
        />
      );
      const words = container.textContent ?? '';
      expect(words).toContain(`${bits} BIT`);
      expect(words).toContain(`BASE ${base}`);
      expect(words).toContain(reading);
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
    expect(container.textContent).toContain('8 BIT');
    expect(container.textContent).toContain('Unsigned');
    rerender(
      <NumberConstant value={{ form: 'number', value: '-200' }} width={248} onCommit={onCommit} />
    );
    expect(container.textContent).toContain('16 BIT');
    expect(container.textContent).toContain('Signed');
    expect(typeIn(container)).toBe('-200');
    expect(onCommit).not.toHaveBeenCalled();
    // And back, wider than the width chosen
    rerender(
      <NumberConstant
        value={{ form: 'number', value: big(2n ** 1023n) }}
        width={248}
        onCommit={onCommit}
      />
    );
    expect(container.textContent).toContain('1024 BIT');
    expect(container.textContent).toContain('Unsigned');
    expect(typeIn(container)).toBe(big(2n ** 1023n));
    expect(onCommit).not.toHaveBeenCalled();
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
