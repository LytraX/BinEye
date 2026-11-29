/**
 * A repeating node's passes in its status popover: one row per pass, its number, size
 * and first bytes. A click on a pass makes it the one the node gives (`pass`: stepping back
 * without rewiring, a real change of the document); the chosen pass is marked, and *Last* goes
 * back to following the end. Passes after the last that counts (the one that failed the text rule
 * or changed nothing) are listed greyed, "not used". The engine lists the first 256.
 */
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import type { BmRepeatFacts } from '@shared/tools/bitsmixer/client/types';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { formatSize, hexPairs } from '@/bitsmixer/utils/format';
import type { RepeatMode } from '@shared/tools/bitsmixer/projection/sheet';
import styles from './status.module.scss';

/** The pass the node gives now: the chosen one, or the last */
export function givenPass(facts: BmRepeatFacts, mode: RepeatMode): number {
  if (facts.output !== undefined) return facts.output;
  return mode.pass === 'last' ? facts.passes : mode.pass;
}

function headBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function RepeatPasses({
  nodeId,
  facts,
  mode,
  onPick,
}: {
  nodeId: string;
  facts: BmRepeatFacts;
  mode: RepeatMode;
  /** After a pass is picked (the popover stays open: its rows show the new choice) */
  onPick?: () => void;
}) {
  const { t } = useTranslation();
  const last = facts.last ?? facts.list.length;
  const given = givenPass(facts, mode);
  const pick = (pass: 'last' | number) => {
    useSheetStore.getState().setRepeat([nodeId], { pass });
    onPick?.();
  };
  const more = Math.max(0, (facts.last ?? 0) - facts.list.length);
  return (
    <div className={styles.passes} data-bm-passes={nodeId}>
      <div
        className={styles.passRows}
        role="listbox"
        aria-label={t('tools.bitsmixer.repeat.title')}
      >
        {facts.list.map((p, i) => {
          const n = i + 1;
          const used = n <= last;
          const chosen = used && n === given;
          return (
            <button
              key={n}
              type="button"
              role="option"
              aria-selected={chosen}
              disabled={!used}
              className={cc([
                styles.passRow,
                chosen && styles.passChosen,
                !used && styles.passUnused,
              ])}
              data-bm-pass={n}
              title={used ? t('tools.bitsmixer.repeat.passHint') : undefined}
              onClick={() => pick(n)}
            >
              <span className={styles.passNumber}>{t('tools.bitsmixer.repeat.pass', { n })}</span>
              <span className={styles.passSize}>{formatSize(p.size)}</span>
              <span className={styles.passHead}>
                {p.head ? hexPairs(headBytes(p.head)) : ''}
                {p.size > p.head.length / 2 && ' …'}
              </span>
              {!used && (
                <span className={styles.passNote}>{t('tools.bitsmixer.repeat.notUsed')}</span>
              )}
            </button>
          );
        })}
        {more > 0 && (
          <span className={styles.passMore}>
            {t('tools.bitsmixer.repeat.more', { count: more })}
          </span>
        )}
      </div>
      {mode.pass !== 'last' && (
        <button
          type="button"
          className={cc([styles.action, styles.passLast])}
          data-bm-pass-last={nodeId}
          title={t('tools.bitsmixer.repeat.lastHint')}
          onClick={() => pick('last')}
        >
          {t('tools.bitsmixer.repeat.last')}
        </button>
      )}
    </div>
  );
}
