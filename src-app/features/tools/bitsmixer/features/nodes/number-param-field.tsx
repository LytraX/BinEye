/**
 * A `number` parameter's control (bitsmixer-nodes.md 4.2): Words' compact number input, without
 * its width chip and bit strip (a parameter has no bit width), with its base chip as a toggle
 * between decimal and hex (kept in the node's forms), and its sign chip only for a parameter that
 * takes negatives. A value outside the spec's range is drawn red, with the range on hover, and
 * isn't sent: the node keeps its last good value (number-param.ts).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CompactNumberInput } from '@ui/controls/compact-number/compact-number-input';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { BmParam } from '@shared/bitsmixer/client/types';
import type { OpParam } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { BytesForm } from '@/bitsmixer/stores/types';
import { baseOf, commit, fromCommitted, isSigned, rangeOf, storedToBigInt } from './number-param';
import styles from './bm-node.module.scss';

/** The field's width: a 16-digit value (the largest seed, or 0x1fffffffffffff) fits at its smallest font */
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
  const stored = storedToBigInt(value) ?? 0n;
  // A committed value out of range: shown, red, never stored
  const [pending, setPending] = useState<bigint | null>(null);
  useEffect(() => setPending(null), [value]);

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
      useSheetStore.getState().setNumberBase(nodeId, param.id, base === 16 ? 16 : 10),
    [nodeId, param.id]
  );
  const hint = useCallback(() => {
    const limits = { min: range.min.toString(), max: range.max.toString() };
    return pending === null
      ? t('controls.numberField.range', limits)
      : t('controls.numberField.outOfRange', {
          ...limits,
          value: pending.toString(),
          kept: stored.toString(),
        });
  }, [pending, range, stored, t]);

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
      />
      <HoverHint hint={hint} placement="top" />
    </span>
  );
}
