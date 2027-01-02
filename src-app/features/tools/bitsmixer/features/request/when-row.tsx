/** When a Request with another one in front of it is sent: by its own Send alone, or after that one too */
import { useTranslation } from 'react-i18next';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { RowChoice } from '@/bitsmixer/features/tree/row-parts';
import { namesText } from '@/bitsmixer/features/secrets/covers';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request.when';

export function WhenRow({ node, front }: { node: RequestNode; front: readonly string[] }) {
  const { t } = useTranslation();
  const isReadOnly = useShownReadOnly();
  if (!front.length) return null;
  const names = namesText(front);
  const choices = [
    { value: 'press' as const, label: t(`${K}.press`) },
    {
      value: 'after' as const,
      label: t(`${K}.after`, { names }),
      hint: t(`${K}.afterHint`, { names }),
    },
  ];
  const current = node.options.after ? 'after' : 'press';
  return (
    <div className={styles.when} data-bm-request-when={current}>
      <RowChoice
        label={choices[Number(current === 'after')].label}
        ariaLabel={t(`${K}.label`)}
        choices={choices}
        current={current}
        inWords
        disabled={isReadOnly}
        data="when"
        onPick={value => {
          const { after: _, ...options } = node.options;
          useSheetStore.getState().editRequest(node.id, {
            options: value === 'after' ? { ...options, after: true } : options,
          });
          flushHistory();
        }}
      />
    </div>
  );
}
