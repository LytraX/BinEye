/** A whole number read as the app's number fields read typing */
import type { BitIntResolution } from '@shared/domain/blocks';
import { readTypedInteger } from '@ui/controls/compact-number/shared/read-integer';
import { ValueProblem } from './document';
import { say } from './texts';

/** The widest number there is */
const MOST_BITS = 1024;

/** The width a field keeps, and its sign where that's fixed too: else a number may have either */
export interface FieldWidth {
  bits: BitIntResolution;
  signed?: boolean;
}

/** In decimal, or with `0x`, `0b` or `0o` before it; without a width, any number up to 1,024 bits */
export function readInteger(text: string, width?: FieldWidth): bigint {
  const bits = width?.bits ?? MOST_BITS;
  const signed = width?.signed;
  const { isValid, value, problem, min, max } = readTypedInteger(
    text,
    { base: 10, bits, signed: signed === false ? 'unsigned' : 'signed' },
    { fullEntry: signed === undefined }
  );
  if (isValid && value !== undefined) return value;
  switch (problem?.kind) {
    case 'prefixDigits':
    case 'prefixEmpty':
    case 'prefixUnit':
      throw new ValueProblem(
        `${say(`controls.numberField.${problem.kind}`, { text: text.trim(), ...problem })}.`
      );
  }
  if (value === undefined) throw new ValueProblem(say('cli.input.integer'));
  if (!width) throw new ValueProblem(say('cli.input.integerSize'));
  const range =
    signed === undefined
      ? { min: -(1n << BigInt(bits - 1)), max: (1n << BigInt(bits)) - 1n }
      : { min, max };
  throw new ValueProblem(
    say('cli.input.range', { min: range.min.toString(), max: range.max.toString() })
  );
}
