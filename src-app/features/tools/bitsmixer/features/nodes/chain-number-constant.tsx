/**
 * A Chain input's number default or test value in Words' number input (bitsmixer-chains.md 5.3), as
 * the Number input node has it.
 */
import { useState } from 'react';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import type { BitIntResolution } from '@shared/domain/blocks';
import type { ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';
import {
  integerConstantText,
  numberConstantText,
  numberConstantValue,
} from '@shared/format/bitsmixer/chain-constants';
import {
  floatPattern,
  floatText,
  INPUT_BITS,
  isFloatText,
  type InputBits,
} from '@shared/tools/bitsmixer/projection/number-input';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';

type Constant = NonNullable<ChainInputNodeDoc['default']>;

/** The narrowest width the Number input offers that holds an integer, signed or not */
function bitsFor(value: bigint, signed: boolean): InputBits {
  for (const bits of INPUT_BITS) {
    const b = BigInt(bits);
    const fits = signed
      ? value >= -(1n << (b - 1n)) && value < 1n << (b - 1n)
      : value >= 0n && value < 1n << b;
    if (fits) return bits;
  }
  return INPUT_BITS[INPUT_BITS.length - 1];
}

/** The widest signed integer's bound: a value at it or above is read unsigned */
const SIGNED_LIMIT = 1n << 1023n;

/**
 * An integer's reading and width in the field: the reading chosen while it holds the value (a
 * negative value is signed; one only an unsigned 1024-bit integer holds is unsigned), and the
 * chosen width widened to the narrowest that holds it. So a value set elsewhere (an undo, a change
 * on another level) is shown as it is, never wrapped
 */
export function integerShown(
  value: bigint,
  chosen: { bits: InputBits; signed: boolean }
): { bits: InputBits; signed: boolean } {
  const signed = value < 0n || (chosen.signed && value < SIGNED_LIMIT);
  return { bits: Math.max(chosen.bits, bitsFor(value, signed)) as InputBits, signed };
}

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
  const integer = read.integer ? read.value : 0n;
  const refused = useOpenChain(s => s.flash);
  const [base, setBase] = useState<number>(read.integer ? read.base : 10);
  const [chosen, setChosen] = useState(() => {
    const signed = integer < 0n;
    return { bits: bitsFor(integer, signed), signed };
  });
  const { bits, signed } = integerShown(integer, reading ?? chosen);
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
  const commit = (next: bigint, nextReading: { bits: InputBits; signed: boolean }) => {
    const changedReading =
      reading && (reading.bits !== nextReading.bits || reading.signed !== nextReading.signed);
    if (next === integer && !changedReading) return;
    onCommit({
      form: 'number',
      value: integerConstantText(next, base),
      ...(reading && { numberReading: nextReading }),
    });
  };
  const pattern = BigInt.asUintN(bits, integer);
  return (
    <CompactNumberInput
      key={refused}
      type="integer"
      base={base}
      intValue={pattern}
      bits={bits as BitIntResolution}
      signed={signed}
      showBase
      fixedWidth={width}
      noWrap
      onBaseChange={setBase}
      onSignChange={next => {
        setChosen({ bits, signed: next });
        // The same bits read the other way, as the Number input's sign chip does
        commit(next ? BigInt.asIntN(bits, pattern) : pattern, { bits, signed: next });
      }}
      onChange={(edited, meta) => {
        const width = (
          meta && INPUT_BITS.includes(meta.bits as InputBits) ? meta.bits : bits
        ) as InputBits;
        const sign = meta?.signed ?? signed;
        setChosen({ bits: width, signed: sign });
        commit(sign ? BigInt.asIntN(width, edited) : BigInt.asUintN(width, edited), {
          bits: width,
          signed: sign,
        });
      }}
    />
  );
}
