/**
 * A Check row's *is*, the tests its type has, and its quantifier: a list's items take all, any, none
 * or exactly n.
 */
import { useTranslation } from 'react-i18next';
import { TextField } from '@ui/controls/text-field/text-field';
import type { CheckQuant, CheckRow, CheckTest } from '@shared/tools/bitsmixer/projection/check';
import { ChoiceChip } from './choice-chip';
import type { Typing } from '@shared/tools/bitsmixer/check/check-words';
import { asTr } from '@shared/tools/bitsmixer/tr';
import styles from './check.module.scss';
import { testsFor } from './operands';

const K = 'tools.bitsmixer.nodes.check';

export function IsChip({
  row,
  typing,
  update,
  openRequest,
}: {
  row: CheckRow;
  typing: Typing;
  update: (p: Partial<CheckRow>) => void;
  openRequest?: number;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const tests = testsFor(row.what, typing);
  return (
    <ChoiceChip<CheckTest>
      label={t(`${K}.tests.${row.test}`)}
      choices={tests.map(v => ({
        value: v,
        label: t(`${K}.tests.${v}`),
        hint: t(`${K}.testHints.${v}`),
      }))}
      current={row.test}
      onPick={test => update({ test })}
      hint={t(`${K}.is`)}
      tone="test"
      data={`is-${row.id}`}
      openRequest={openRequest}
    />
  );
}

export function QuantChip({
  row,
  update,
}: {
  row: CheckRow;
  update: (p: Partial<CheckRow>) => void;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const quant = row.quant ?? 'all';
  return (
    <ChoiceChip<CheckQuant>
      label={t(`${K}.quant.${quant}`, { n: row.n ?? 0 })}
      choices={(['all', 'any', 'none', 'exactly'] as const).map(v => ({
        value: v,
        label: t(`${K}.quant.${v}`, { n: 'n' }),
        hint: t(`${K}.quantHints.${v}`),
      }))}
      current={quant}
      onPick={q =>
        update({
          quant: q === 'all' ? undefined : q,
          ...(q === 'exactly' ? { n: row.n ?? 1 } : {}),
        })
      }
      hint={t(`${K}.quantHint`)}
      tone="quiet"
      data={`quant-${row.id}`}
      stayOpen={quant === 'exactly'}
    >
      {quant === 'exactly' && (
        <div className={styles.editor}>
          <TextField
            value={String(row.n ?? 0)}
            label={t(`${K}.typed.count`)}
            lines={false}
            check={v => (/^\d+$/.test(v.trim()) ? null : t(`${K}.why.noCount`))}
            onChange={v => update({ n: Number(v.trim()) })}
          />
        </div>
      )}
    </ChoiceChip>
  );
}
