/**
 * What the texts need of `Intl`, which the program's engine lacks: English plural forms, and
 * numbers with separators. The same results as a browser's in `en-US`
 */

type PluralForm = 'one' | 'two' | 'few' | 'other';

/** "1 item", "2 items"; as ordinals, "1st", "2nd", "3rd", "4th" */
export class EnglishPluralRules {
  private readonly ordinal: boolean;

  constructor(_locales?: unknown, options?: { type?: string }) {
    this.ordinal = options?.type === 'ordinal';
  }

  select(n: number): PluralForm {
    if (!this.ordinal) return n === 1 ? 'one' : 'other';
    const ten = n % 10;
    const hundred = n % 100;
    if (ten === 1 && hundred !== 11) return 'one';
    if (ten === 2 && hundred !== 12) return 'two';
    if (ten === 3 && hundred !== 13) return 'few';
    return 'other';
  }

  resolvedOptions(): { pluralCategories: PluralForm[] } {
    return { pluralCategories: this.ordinal ? ['few', 'one', 'two', 'other'] : ['one', 'other'] };
  }
}

const separated = (digits: string) => digits.replace(/\B(?=(\d{3})+$)/g, ',');

/** The decimals `toLocaleString` shows at most */
const DECIMALS = 3;

/**
 * A positive number's whole part and decimals. A half goes away from zero by the number's shortest
 * text, not by its binary value as `toFixed` rounds
 */
function rounded(n: number): { whole: string; decimals: string } {
  const [mantissa, exponent] = n.toExponential().split('e');
  const digits = mantissa.replace('.', '');
  const kept = Number(exponent) + 1 + DECIMALS;
  let value = BigInt(kept > 0 ? digits.slice(0, kept).padEnd(kept, '0') : '0');
  if (kept >= 0 && (digits[kept] ?? '0') >= '5') value += 1n;
  const text = value.toString().padStart(DECIMALS + 1, '0');
  return { whole: text.slice(0, -DECIMALS), decimals: text.slice(-DECIMALS).replace(/0+$/, '') };
}

/** A number as `toLocaleString('en-US')` writes it */
export function localeNumber(value: number | bigint): string {
  if (Number.isNaN(value)) return 'NaN';
  const sign = value < 0 || Object.is(value, -0) ? '-' : '';
  if (typeof value === 'bigint') return sign + separated(String(value < 0n ? -value : value));
  const n = Math.abs(value);
  if (n === Infinity) return `${sign}∞`;
  const { whole, decimals } = rounded(n);
  return sign + separated(whole) + (decimals ? `.${decimals}` : '');
}

/** Gives an engine without `Intl` what the texts use of it */
export function installIntl(): void {
  if (typeof Intl !== 'undefined') return;
  Object.assign(globalThis, { Intl: { PluralRules: EnglishPluralRules } });
  Number.prototype.toLocaleString = function (this: number) {
    return localeNumber(Number(this));
  };
  BigInt.prototype.toLocaleString = function (this: bigint) {
    return localeNumber(BigInt(this));
  };
}
