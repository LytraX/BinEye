/** A Words number or switch given a value as if it were typed into it */
import type { NumberSheetV2, Resolution } from '../../format/words';
import type { BitIntResolution } from '@shared/domain/blocks';
import { numberNodeEntry } from '@/words/features/calculator/node-types/number/entry';
import {
  isTopSigned,
  type ValueNumberNode,
} from '@/words/features/calculator/node-types/number/model';
import type { SwitchNode } from '@/words/features/calculator/node-types/switch/model';
import { ValueProblem, type GivenValue, type SavedValue } from '../document';
import { readInteger } from '../integer';
import { typedNumber } from '../number-text';
import { say } from '../texts';

/** A number as its decimal line shows it, with the width and the sign it's read by */
export function savedNumber({
  int,
  intResolution: bits,
  signMap,
}: Pick<NumberSheetV2, 'int' | 'signMap'> & { intResolution: BitIntResolution }): SavedValue {
  const signed = isTopSigned(signMap, bits);
  const value = signed ? BigInt.asIntN(bits, int) : BigInt.asUintN(bits, int);
  return { text: value.toString(), bits, signed };
}

/** A number sheet keeps its width and sign. A prefixed number is typed in that base's line: its bits */
export function givenSheet(sheet: NumberSheetV2, given: GivenValue): NumberSheetV2 {
  const { intResolution: bits } = sheet;
  const text = typedNumber(given);
  const isPattern = /^\s*0[xbo]/i.test(text);
  const signed = !isPattern && isTopSigned(sheet.signMap, bits);
  return { ...sheet, int: BigInt.asUintN(bits, readInteger(text, { bits, signed })) };
}

/** A Number takes the width of what's typed in its decimal line, and keeps its sign if it can */
export function givenNumber(node: ValueNumberNode, given: GivenValue): ValueNumberNode {
  const { int, intResolution, signMap } = node;
  const { signed, ...next } = numberNodeEntry(
    {
      int,
      intResolution: intResolution as Resolution,
      signed: isTopSigned(signMap, intResolution),
    },
    { kind: 'decimal', value: readInteger(typedNumber(given)) }
  );
  return { ...node, ...next, signMap: { [`0:${next.intResolution}`]: signed } };
}

const ON = new Set(['on', 'true', '1']);
const OFF = new Set(['off', 'false', '0']);

export function givenSwitch(node: SwitchNode, given: GivenValue): SwitchNode {
  const text = typedNumber(given).trim().toLowerCase();
  if (!ON.has(text) && !OFF.has(text)) throw new ValueProblem(say('cli.input.switch'));
  return { ...node, on: ON.has(text) };
}
