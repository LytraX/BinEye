/** A typed integer's value, or why it isn't one */
import { validateMultibaseNumber } from '@utils/integer/validate';
import { readSize } from '@shared/utils/size-units';
import { readPrefixed, withoutDigitSeparators } from './prefixes';

/** Why a typed integer isn't read: a size's or a prefix's */
export type TextProblemKind =
  | 'notWhole'
  | 'notSize'
  | 'prefixDigits'
  | 'prefixEmpty'
  | 'prefixUnit';

export interface TextProblem {
  kind: TextProblemKind;
  text: string;
  /** A prefix's base (16, 2, 8) */
  base?: number;
  /** The first character that isn't one of its digits (`prefixDigits`) */
  found?: string;
}

/** Why a typed text isn't read, without the text */
export type IntegerProblem = Omit<TextProblem, 'text'>;

export type IntegerOptions = Parameters<typeof validateMultibaseNumber>[1];

/** What a field takes beside an integer of its base */
export interface IntegerEntry {
  /** Positive values up to the unsigned range of the width */
  fullEntry?: boolean;
  /** A minus before the digits of a base other than 10 */
  exact?: boolean;
  /** A size (`1 GiB`) */
  sizeUnits?: boolean;
}

/**
 * The field's own forms (an integer, `0x…` in its base; `_` between digits), then a prefix's
 * (`0x1F`, `0b1010`, `0o17`: prefixes.ts, with the base it sets), then with `sizeUnits` a size
 * (`1 GiB`), in the same bounds; its problem when it's none of them
 */
export function readTypedInteger(text: string, options: IntegerOptions, entry: IntegerEntry = {}) {
  const clean = withoutDigitSeparators(text);
  const signed =
    entry.fullEntry && !clean.trimStart().startsWith('-') ? 'unsigned' : options.signed;
  const v = validateMultibaseNumber(clean, {
    ...options,
    signed,
    allowNegativeForNonDecimal: entry.exact || options.allowNegativeForNonDecimal,
  });
  const read = (
    isValid: boolean,
    value: bigint | undefined,
    problem: IntegerProblem | null = null,
    prefixBase: number | null = null
  ) => ({ ...v, isValid, value, problem, prefixBase });
  if (v.value !== undefined || text.trim() === '') return read(v.isValid, v.value);
  const prefixed = readPrefixed(text);
  if (prefixed.kind === 'number') {
    const fits = prefixed.value >= v.min && prefixed.value <= v.max;
    return read(fits, prefixed.value, null, prefixed.base);
  }
  if (prefixed.kind !== 'none') {
    return read(false, undefined, {
      kind: prefixed.kind,
      base: prefixed.base,
      ...(prefixed.kind === 'prefixDigits' ? { found: prefixed.found } : {}),
    });
  }
  if (!entry.sizeUnits) return read(v.isValid, v.value);
  const size = readSize(text);
  if (size.kind !== 'bytes') return read(false, undefined, { kind: size.kind });
  const fits = size.value >= v.min && size.value <= v.max;
  return read(fits, fits ? size.value : undefined);
}
