/**
 * A Chain input's number default or test value in Words' number input (bitsmixer-chains.md 5.3), as
 * the Number input node has it.
 */
import { useState } from 'react';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import type { ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';
import {
  integerConstantText,
  numberConstantText,
  numberConstantValue,
} from '@shared/format/bitsmixer/chain-constants';
import {
  floatPattern,
  floatText,
  adaptedInteger,
  isFloatText,
  numberInputInteger,
  type IntegerReading,
} from '@shared/tools/bitsmixer/projection/number-input';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { ChainNumberDisclosure } from './chain-number-disclosure';
import { IntegerInput } from './integer-input';

type Constant = NonNullable<ChainInputNodeDoc['default']>;

/**
 * A number in Words' number input, as the Number input node has it: an integer in any form the
 * format takes, up to 1024 bits, signed or not (its chips), or a float. A change commits in the base
 * shown; an edit that gives the same number commits nothing, so the stored text stays as it was
 */
export function NumberConstant({
  value,
  width,
  onCommit,
}: {
  value: Constant;
  /** The field's width, in px */
  width: number;
  onCommit: (value: Constant) => void;
}) {
  const text = numberConstantText(String(value.value), value.form);
  const reading = value.numberReading;
  const read =
    reading && isFloatText(text)
      ? { integer: false as const, value: Number(text) }
      : (numberConstantValue(String(value.value), value.form) ?? {
          integer: true as const,
          value: 0n,
          base: 10 as const,
        });
  const refused = useOpenChain(s => s.flash);
  const [base, setBase] = useState<number>(read.integer ? read.base : 10);
  if (!read.integer) {
    return (
      <CompactNumberInput
        key={refused}
        type="float"
        base={10}
        intValue={floatPattern(text)}
        bits={64}
        showBits={false}
        showBase
        fixedWidth={width}
        noWrap
        onChange={pattern => {
          const next = floatText(pattern);
          if (pattern === floatPattern(text)) return;
          onCommit({
            form: 'number',
            value: Object.is(Number(next), 0) && pattern >> 63n ? '-0.0' : next,
            ...(reading && { numberReading: reading }),
          });
        }}
      />
    );
  }
  const integer = reading?.widthChosen ? numberInputInteger({ text, ...reading }) : read.value;
  const currentReading: IntegerReading = reading?.widthChosen ? reading : adaptedInteger(integer);
  const commit = (next: bigint, nextReading: IntegerReading) => {
    const changedReading =
      currentReading.bits !== nextReading.bits ||
      currentReading.signed !== nextReading.signed ||
      Boolean(currentReading.widthChosen) !== Boolean(nextReading.widthChosen);
    if (next === integer && !changedReading) return;
    onCommit({
      form: 'number',
      value: integerConstantText(next, base),
      numberReading: nextReading,
    });
  };
  return (
    <IntegerInput
      key={refused}
      base={base}
      value={integer}
      reading={currentReading}
      clippedAction={() => (
        <ChainNumberDisclosure
          key={`${base}:${integer}`}
          text={integerConstantText(integer, base)}
        />
      )}
      fixedWidth={width}
      onBaseChange={setBase}
      onCommit={commit}
    />
  );
}
