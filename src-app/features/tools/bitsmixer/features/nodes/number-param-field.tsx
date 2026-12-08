import { historyTyping } from '@/bitsmixer/stores/history';
/**
 * A `number` parameter's control (bitsmixer-nodes.md 4.2): Words' compact number input, without
 * its width chip and bit strip (a parameter has no bit width), with its base chip as a toggle
 * between decimal and hex (kept in the node's forms), and its sign chip only for a parameter that
 * takes negatives. A value outside the spec's range is drawn red, with the range on hover, and
 * isn't sent: the node keeps its last good value (number-param.ts).
 *
 * A parameter marked `"unit": "bytes"` reads sizes too (`1 GiB`, `-2 KiB`: the shared
 * control's `sizeUnits`), and its pill shows the value's largest exact IEC unit; a typed text that
 * isn't a size is said in words in the hover, before the range.
 *
 * Every number parameter reads `0x1F`, `0b1010` and `0o17` (the shared control's
 * prefixes): the base chip turns to the prefix's base (kept in the node's forms: `hex`, `bin`,
 * `oct`), and a prefix that isn't read is said in words in the hover, before the range.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { TextProblem } from '@ui/controls/compact-number/compact-number-input/types';
import type { NumberParamBase, ParamForm } from '@shared/tools/bitsmixer/projection/sheet';
import { baseOf, commit, fromCommitted, isSigned, rangeOf, storedToBigInt } from './number-param';
import styles from './bm-node.module.scss';

/**
 * The field's width: a 16-digit value (Random's largest seed, or 0x1fffffffffffff) fits at its
 * smallest font, and so do xxHash's 20-digit seeds (18446744073709551615 at 100 %)
 */
const FIELD_WIDTH = 168;

/** The hover's words for a typed text that isn't read */
const PROBLEM_WORDS = {
  notWhole: 'controls.numberField.sizeNotWhole',
  notSize: 'controls.numberField.sizeNotSize',
  prefixDigits: 'controls.numberField.prefixDigits',
  prefixEmpty: 'controls.numberField.prefixEmpty',
  prefixUnit: 'controls.numberField.prefixUnit',
} as const satisfies Record<TextProblem['kind'], string>;

interface NumberParamFieldProps {
  nodeId: string;
  param: OpParam;
  value: BmParam;
  form?: ParamForm;
  /** Another input decides it: shown, not editable */
  locked: boolean;
  /** How many the op found to pick from (PEM decode's blocks): "of N" after the field, N its top */
  count?: number | null;
}

export function NumberParamField({
  nodeId,
  param,
  value,
  form,
  locked,
  count = null,
}: NumberParamFieldProps) {
  const { t } = useTranslation();
  const range = useMemo(() => {
    const r = rangeOf(param);
    return count !== null && count > 0 && BigInt(count) < r.max ? { ...r, max: BigInt(count) } : r;
  }, [param, count]);
  const signed = isSigned(range);
  const stored = storedToBigInt(value, range) ?? 0n;
  // A committed value out of range: shown, red, never stored
  const [pending, setPending] = useState<bigint | null>(null);
  useEffect(() => setPending(null), [value]);
  // A typed text that isn't read (a size; a prefix): why, for the hover
  const bytes = param.unit === 'bytes';
  const [textProblem, setTextProblem] = useState<TextProblem | null>(null);

  const onChange = useCallback(
    (pattern: bigint, meta?: { signed: boolean; bits: number }) => {
      const r = commit(fromCommitted(pattern, meta), range);
      if ('store' in r) {
        setPending(null);
        useSheetStore.getState().setParam(nodeId, param.id, r.store);
      } else {
        setPending(r.pending);
      }
    },
    [nodeId, param.id, range]
  );
  const onBaseChange = useCallback(
    (base: number) =>
      useSheetStore
        .getState()
        .setNumberBase(
          nodeId,
          param.id,
          ([2, 8, 16].includes(base) ? base : 10) as NumberParamBase
        ),
    [nodeId, param.id]
  );
  const hint = useCallback(() => {
    const limits = { min: range.min.toString(), max: range.max.toString() };
    if (textProblem) {
      const why = t(PROBLEM_WORDS[textProblem.kind], {
        text: textProblem.text,
        base: textProblem.base,
        found: textProblem.found,
      });
      return `${why}. ${t('controls.numberField.range', limits)}`;
    }
    return pending === null
      ? t('controls.numberField.range', limits)
      : t('controls.numberField.outOfRange', {
          ...limits,
          value: pending.toString(),
          kept: stored.toString(),
        });
  }, [pending, range, stored, textProblem, t]);

  return (
    <>
      <span className={styles.numberField} data-bm-number-param={param.id}>
        <CompactNumberInput
          onTyping={historyTyping}
          type="integer"
          base={baseOf(form)}
          intValue={pending ?? stored}
          signed={signed}
          showBits={false}
          showBase
          showSign={signed}
          noWrap
          fixedWidth={FIELD_WIDTH}
          locked={locked}
          invalid={pending !== null}
          onChange={onChange}
          onBaseChange={locked ? undefined : onBaseChange}
          sizeUnits={bytes}
          onTextProblem={setTextProblem}
        />
        <HoverHint hint={hint} placement="top" />
      </span>
      {count !== null && (
        <span className={styles.ofCount} data-bm-of-count={count}>
          {t('tools.bitsmixer.nodes.ofCount', { count })}
        </span>
      )}
    </>
  );
}
