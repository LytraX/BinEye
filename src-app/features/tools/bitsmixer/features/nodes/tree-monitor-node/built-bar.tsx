/**
 * The Tree monitor's bar on a record an op built.
 */
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { opTitle } from '@shared/tools/bitsmixer/ops';
import { useBuiltFacts } from '@/bitsmixer/features/tree/use-record-origin';
import treeStyles from '@/bitsmixer/features/tree/tree-view.module.scss';
import { formatSize } from '@shared/utils/format-size';
import styles from '../bm-node.module.scss';

/**
 * A built record's part of the bar: the op that built it as the chip, the record's own
 * size (its JSON's, as its port says), and what it was built from ("from 2.5 MiB of JPEG")
 */
export function BuiltBar({ facts }: { facts: ReturnType<typeof useBuiltFacts> }) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.nodes.tree.built' as const;
  const op = facts?.op ? opTitle(facts.op) : null;
  const inputSize = facts?.inputSize ?? null;
  const from =
    inputSize === null
      ? null
      : facts?.format
        ? t(`${K}.from`, { size: formatSize(inputSize), format: facts.format })
        : t(facts?.inputText ? `${K}.fromText` : `${K}.fromBytes`, { size: formatSize(inputSize) });
  return (
    <>
      <span
        className={treeStyles.format}
        style={{ position: 'relative' }}
        data-bm-tree-format="built"
      >
        {op ?? t(`${K}.record`)}
        <HoverHint
          kind="state"
          hint={() => (op ? t(`${K}.chipHint`, { op }) : t(`${K}.chipHintNone`))}
        />
      </span>
      {facts?.json?.size != null && (
        <span className={styles.monitorSize} style={{ position: 'relative' }} data-bm-tree-size>
          {formatSize(facts.json.size)}
          <HoverHint
            kind="state"
            hint={() => t(`${K}.size`, { size: formatSize(facts.json?.size ?? 0) })}
          />
        </span>
      )}
      {from && (
        <span className={styles.monitorAt} style={{ position: 'relative' }} data-bm-tree-source>
          {from}
          <HoverHint
            kind="state"
            hint={() =>
              t(`${K}.fromHint`, { op: op ?? t(`${K}.record`), size: formatSize(inputSize ?? 0) })
            }
          />
        </span>
      )}
    </>
  );
}
