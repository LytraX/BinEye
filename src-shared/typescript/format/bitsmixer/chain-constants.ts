// The default number options use a dot and no group separator. The engine reads the value.
export function numberConstantText(value: string, form: string): string {
  const text = value.replace(/^[ \t\n\r\v\f\u00a0\u202f]+|[ \t\n\r\v\f\u00a0\u202f]+$/g, '');
  const prefix = form === 'hex' ? '0x' : form === 'bin' ? '0b' : form === 'oct' ? '0o' : '';
  const hasPrefix = text.replace(/^[+-]/, '').toLowerCase().startsWith(prefix);
  return hasPrefix ? text : text.replace(/^([+-]?)/, `$1${prefix}`);
}

const INTEGER_TEXT = /^[+-]?(?:0x[\da-f]+|0b[01]+|0o[0-7]+|\d+)$/i;

/** A number constant as its field shows it: an integer by its sign and digits, or a float */
export type NumberConstantValue =
  | { integer: true; value: bigint; base: 2 | 8 | 10 | 16 }
  | { integer: false; value: number };

/**
 * What a number constant holds: every integer form `numberConstantFits` takes (decimal, `0x`, `0b`,
 * `0o`, a sign, `+`) as an integer at its full width, its sign read apart from the digits; a float
 * otherwise. Null when it doesn't fit
 */
export function numberConstantValue(value: string, form: string): NumberConstantValue | null {
  if (!numberConstantFits(value, form)) return null;
  const integer = integerConstantOf(value, form);
  return integer ?? { integer: false, value: Number(numberConstantText(value, form)) };
}

/**
 * The integer a number constant's text holds in any integer form (decimal, `0x`, `0b`, `0o`, a
 * sign, `+`), its sign read apart from the digits, whatever its size; null when the text isn't one
 */
export function integerConstantOf(
  value: string,
  form: string
): Extract<NumberConstantValue, { integer: true }> | null {
  const text = numberConstantText(value, form);
  if (!INTEGER_TEXT.test(text)) return null;
  const unsigned = text.replace(/^[+-]/, '');
  const magnitude = BigInt(unsigned);
  const prefix = unsigned.slice(0, 2).toLowerCase();
  const base = prefix === '0x' ? 16 : prefix === '0b' ? 2 : prefix === '0o' ? 8 : 10;
  return { integer: true, value: text.startsWith('-') ? -magnitude : magnitude, base };
}

/** An integer as a number constant's text in a base: its sign, then the base's prefix and digits */
export function integerConstantText(value: bigint, base: number): string {
  const prefix = base === 16 ? '0x' : base === 2 ? '0b' : base === 8 ? '0o' : '';
  const magnitude = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${prefix}${magnitude.toString(prefix ? base : 10)}`;
}

export function numberConstantFits(value: string, form: string): boolean {
  const text = numberConstantText(value, form);
  if (/\s/.test(text)) return false;
  if (INTEGER_TEXT.test(text)) {
    const negative = text.startsWith('-');
    const unsigned = text.replace(/^[+-]/, '');
    const radix = /^0[xbo]/i.test(unsigned) ? unsigned.slice(0, 2) : '';
    const digits = unsigned.slice(radix.length);
    const significant = digits.replace(/^0+/, '');
    // At most 1024 significant binary digits fit in any base.
    if (significant.length > 1024) return false;
    const magnitude = BigInt(significant ? radix + significant : '0');
    return negative ? magnitude <= 2n ** 1023n : magnitude < 2n ** 1024n;
  }
  return (
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text))
  );
}

export interface ListNumberReading {
  mark?: 'dot' | 'comma';
  group?: 'none' | 'comma' | 'dot' | 'space' | 'apostrophe' | 'underscore';
  as?: 'automatic' | 'integer' | 'floating';
}

const GROUP_CHAR = {
  none: '',
  comma: '[,]',
  dot: '[.]',
  space: '[ \u00a0\u202f]',
  apostrophe: "['\u2019]",
  underscore: '[_]',
};

const BASE_DIGITS = { x: '[0-9a-f]', o: '[0-7]', b: '[01]' } as const;

function groupedDigits(digit: string, separator: string): string {
  return separator ? digit + '(?:' + separator + '?' + digit + ')*' : digit + '+';
}

/** Validate the List input reader's syntax, range and integer mode. */
function listNumberFits(
  line: string,
  { mark = 'dot', group = 'none', as = 'automatic' }: ListNumberReading
): boolean {
  if (mark === group) return false;
  const text = numberConstantText(line, 'number');
  const separator = GROUP_CHAR[group];
  const ungroup = (digits: string) =>
    separator ? digits.replace(new RegExp(separator, 'g'), '') : digits;
  const base = /^([+-]?)0([xob])(.*)$/i.exec(text);
  if (base) {
    const [, sign, prefix, digits] = base;
    const digit = BASE_DIGITS[prefix.toLowerCase() as keyof typeof BASE_DIGITS];
    if (!new RegExp('^' + groupedDigits(digit, separator) + '$', 'i').test(digits)) return false;
    const unsigned = '0' + prefix + ungroup(digits);
    return as === 'floating'
      ? Number.isFinite(Number(unsigned))
      : numberConstantFits(sign + unsigned, 'number');
  }

  const whole = groupedDigits('[0-9]', separator);
  const decimal = mark === 'dot' ? '[.]' : '[,]';
  const pattern = new RegExp(
    '^([+-]?)(' + whole + ')?(?:' + decimal + '([0-9]*))?(?:[eE]([+-]?[0-9]+))?$'
  );
  const parts = pattern.exec(text);
  if (!parts) return false;
  const [, sign, int = '', frac, exp] = parts;
  if (!int && !frac) return false;
  const integral = ungroup(int);
  if (as === 'floating' || (as === 'automatic' && (frac !== undefined || exp !== undefined))) {
    // At very large exponents the reader caps the exponent before converting to binary64.
    const exponent = Math.max(-100_000_000, Math.min(100_000_000, Number(exp ?? 0)));
    return Number.isFinite(Number(sign + (integral || '0') + '.' + (frac ?? '') + 'e' + exponent));
  }
  const significant = (integral + (frac ?? '')).replace(/^0+/, '');
  if (!significant) return true;
  const digits = significant.replace(/0+$/, '');
  const scale = Number(exp ?? 0) - (frac?.length ?? 0) + significant.length - digits.length;
  return (
    scale >= 0 &&
    digits.length + scale <= 309 &&
    numberConstantFits(sign + digits + '0'.repeat(scale), 'number')
  );
}

/** The first invalid line, from 1. A trailing line break adds no item. */
export function badListLine(
  type: string,
  text: string,
  reading?: ListNumberReading
): number | null {
  if (!text || type === 'list<text>') return null;
  const lines = text.split(/\r\n|[\r\n]/);
  if (lines.at(-1) === '') lines.pop();
  const bad = lines.findIndex(line => {
    switch (type) {
      case 'list<bytes>':
        return !isPairedHex(line.replace(/[ \t]/g, ''));
      case 'list<number>':
        return reading ? !listNumberFits(line, reading) : !numberConstantFits(line, 'number');
      case 'list<bool>':
        return line !== 'true' && line !== 'false';
      default:
        return true;
    }
  });
  return bad < 0 ? null : bad + 1;
}

export function listConstantFits(type: string, text: string, reading?: ListNumberReading): boolean {
  return badListLine(type, text, reading) === null;
}

export function isPairedHex(value: string): boolean {
  return value.length % 2 === 0 && !/[^0-9a-f]/i.test(value);
}
