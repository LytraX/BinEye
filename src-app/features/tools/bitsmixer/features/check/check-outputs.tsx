/**
 * The Check monitor's two outputs, with the values they give: *passed*, and how many rows failed.
 */
import React from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { CHECK_FAILURES, CHECK_PASSED, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { useIsAged } from '@/bitsmixer/features/nodes/use-wired-source';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import styles from './check.module.scss';
import { useFailuresCount } from './use-failures-count';

const K = 'tools.bitsmixer.nodes.check';

const OUTPUT_ROW_HEIGHT = 24;

export function OutputsSection({
  check,
  anchors,
}: {
  check: string;
  anchors: Map<string, React.RefObject<HTMLElement | null>>;
}) {
  const { t: tr } = useTranslation();
  const t = asTr(tr);
  const sum = useEngineStore(s => s.results[summaryId(check)]);
  const cancelled = useEngineStore(s => s.cancelled[summaryId(check)] === true);
  const isAged = useIsAged(summaryId(check));
  const value = cc([styles.outputValue, isAged && nodeStyles.old]);
  const none = cancelled ? t('tools.bitsmixer.strip.cancelled') : '…';
  const failures = useFailuresCount(check) ?? none;
  const passed = cancelled || !sum || sum.error ? none : sum.head[0] === 1 ? 'true' : 'false';
  return (
    <div className={styles.outputs} data-bm-check-outputs={check}>
      <div
        ref={anchors.get(CHECK_PASSED) as React.Ref<HTMLDivElement>}
        className={styles.outputRow}
        data-node-canvas-port-row
        style={{ height: OUTPUT_ROW_HEIGHT }}
      >
        <span className={styles.outputLabel}>
          {t(`${K}.outputs.passed`)}
          <HoverHint kind="help" hint={() => t(`${K}.outputs.passedHint`)} />
        </span>
        <span className={value} data-bm-check-passed={passed}>
          {passed}
        </span>
      </div>
      <div
        ref={anchors.get(CHECK_FAILURES) as React.Ref<HTMLDivElement>}
        className={styles.outputRow}
        data-node-canvas-port-row
        style={{ height: OUTPUT_ROW_HEIGHT }}
      >
        <span className={styles.outputLabel}>
          {t(`${K}.outputs.failures`)}
          <HoverHint kind="help" hint={() => t(`${K}.outputs.failuresHint`)} />
        </span>
        <span className={value} data-bm-check-failures={failures}>
          {failures}
        </span>
      </div>
    </div>
  );
}
