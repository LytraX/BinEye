/**
 * The value a parameter's control would store for one it is given (param-row.tsx draws them), or
 * why the control wouldn't: an option that isn't offered, a number outside its range, hex that isn't
 * whole bytes. A value the control stores and the op then refuses (a key of a wrong length, a
 * pattern that doesn't read) is stored here too: the node shows its error
 */
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { alphabetProblem } from '@shared/tools/bitsmixer/alphabet';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { givenToBigInt, inRange, rangeOf, toStored } from '@shared/tools/bitsmixer/number-param';
import { parseHexInput } from '@shared/utils/hex';

/** Why a value isn't one the parameter's control gives */
export type ParamProblem =
  | { problem: 'option'; options: string }
  | { problem: 'bool' | 'text' | 'hex' | 'line' | 'encoding' }
  | { problem: 'range'; min: string; max: string }
  | { problem: 'alphabet'; error: string; values: Record<string, string> };

export function paramValue(param: OpParam, given: unknown): { value: BmParam } | ParamProblem {
  switch (param.type) {
    case 'enum':
      return typeof given === 'string' && param.values?.includes(given)
        ? { value: given }
        : { problem: 'option', options: (param.values ?? []).join(', ') };
    case 'bool':
      return typeof given === 'boolean' ? { value: given } : { problem: 'bool' };
    case 'int':
    case 'number': {
      const range = rangeOf(param);
      const value = givenToBigInt(given, range);
      return value !== null && inRange(value, range)
        ? { value: toStored(value, range) }
        : { problem: 'range', min: String(range.min), max: String(range.max) };
    }
    case 'bytes': {
      const { hex: text = null, ...more } = (given ?? {}) as { hex?: unknown };
      if (Object.keys(more).length) return { problem: 'hex' };
      const hex = typeof text === 'string' ? parseHexInput(text) : null;
      return hex === null ? { problem: 'hex' } : { value: { hex } };
    }
    case 'encoding': {
      if (typeof given !== 'string') return { problem: 'encoding' };
      if (param.values?.includes(given)) return { value: given };
      const encoding = given ? encodingOf(given) : null;
      return encoding ? { value: encoding.id } : { problem: 'encoding' };
    }
    default: {
      if (typeof given !== 'string') return { problem: 'text' };
      // An alphabet, a name and a pattern are typed on one line
      const oneLine = param.alphabet || param.lines === false || param.type === 'regex';
      if (oneLine && /[\r\n]/.test(given)) return { problem: 'line' };
      const wrong = param.alphabet && alphabetProblem(given, param.alphabet);
      return wrong ? { problem: 'alphabet', ...wrong } : { value: given };
    }
  }
}
