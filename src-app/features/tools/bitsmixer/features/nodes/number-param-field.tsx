/**
 * A `number` parameter's control (bitsmixer-nodes.md 4.2): Words' compact number input, without
 * its width chip and bit strip (a parameter has no bit width), with its base chip as a toggle
 * between decimal and hex (kept in the node's forms), and its sign chip only for a parameter that
 * takes negatives. A value outside the spec's range is drawn red, with the range on hover, and
 * isn't sent: the node keeps its last good value (number-param.ts).
 *
 * A parameter marked `"unit": "bytes"` (task 144) reads sizes too (`1 GiB`, `-2 KiB`: the shared
 * control's `sizeUnits`), and its pill shows the value's largest exact IEC unit; a typed text that
 * isn't a size is said in words in the hover, before the range.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { BmParam } from '@shared/bitsmixer/client/types';
import type { OpParam } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { BytesForm } from '@/bitsmixer/stores/types';
import {
  baseOf,
  commit,
  fromCommitted,
  isSigned,
  isTextNumber,
  rangeOf,
  storedToBigInt,
} from './number-param';
import styles from './bm-node.module.scss';

/**
 * The field's width: a 16-digit value (Random's largest seed, or 0x1fffffffffffff) fits at its
 * smallest font, and so do xxHash's 20-digit seeds (task 149: 18446744073709551615 at 100 %)
 */
const FIELD_WIDTH = 168;

interface NumberParamFieldProps {
  nodeId: string;
  param: OpParam;
  value: BmParam;
  form?: BytesForm;
  /** Another input decides it: shown, not editable */
  locked: boolean;
}

export function NumberParamField({ nodeId, param, value, form, locked }: NumberParamFieldProps) {
  const { t } = useTranslation();
  const range = useMemo(() => rangeOf(param), [param]);
  const signed = isSigned(range);
  // A text parameter (task 149: a 64-bit seed) keeps its value as decimal digits
  const asText = isTextNumber(param);
  const stored = storedToBigInt(value) ?? 0n;
  // A committed value out of range: shown, red, never stored
  const [pending, setPending] = useState<bigint | null>(null);
  useEffect(() => setPending(null), [value]);
  // A size typed that isn't one (task 144): why, for the hover
  const bytes = param.unit === 'bytes';
  const [sizeProblem, setSizeProblem] = useState<{
    kind: 'notWhole' | 'notSize';
    text: string;
  } | null>(null);

  const onChange = useCallback(
    (pattern: bigint, meta?: { signed: boolean; bits: number }) => {
      const r = commit(fromCommitted(pattern, meta), range, asText);
      if ('store' in r) {
        setPending(null);
        useSheetStore.getState().setParam(nodeId, param.id, r.store);
      } else {
        setPending(r.pending);
      }
    },
    [nodeId, param.id, range, asText]
  );
  const onBaseChange = useCallback(
    (base: number) =>
      useSheetStore.getState().setNumberBase(nodeId, param.id, base === 16 ? 16 : 10),
    [nodeId, param.id]
  );
  const hint = useCallback(() => {
    const limits = { min: range.min.toString(), max: range.max.toString() };
    if (sizeProblem) {
      const why = t(
        sizeProblem.kind === 'notWhole'
          ? 'controls.numberField.sizeNotWhole'
          : 'controls.numberField.sizeNotSize',
        { text: sizeProblem.text }
      );
      return `${why}. ${t('controls.numberField.range', limits)}`;
    }
    return pending === null
      ? t('controls.numberField.range', limits)
      : t('controls.numberField.outOfRange', {
          ...limits,
          value: pending.toString(),
          kept: stored.toString(),
        });
  }, [pending, range, stored, sizeProblem, t]);

  return (
    <span className={styles.numberField} data-bm-number-param={param.id}>
      <CompactNumberInput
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
        onSizeProblem={bytes ? setSizeProblem : undefined}
      />
      <HoverHint hint={hint} placement="top" />
    </span>
  );
}
