/**
 * The empty sheet says, quietly, where to start (the user's first use, 2026-11-19): the picker on
 * the left, and, where the sheet takes a dropped file, dropping one. It goes with the first node.
 */
import { useTranslation } from 'react-i18next';
import { LuArrowLeft, LuFileDown } from 'react-icons/lu';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import styles from './bitsmixer-sheet.module.scss';

export function EmptyHint({ dropFiles }: { dropFiles: boolean }) {
  const { t } = useTranslation();
  const empty = useSheetStore(s => s.nodes.length === 0);
  // Not over the notice of a sheet that didn't reopen (reopen-notice.tsx)
  const reopen = useDocStore(s => s.reopen !== null);
  if (!empty || reopen) return null;
  return (
    <div className={styles.emptyHint} data-bm-empty-hint>
      <div className={styles.emptyHintBox}>
        <div className={styles.emptyHintLine}>
          <LuArrowLeft className={styles.emptyHintGlyph} aria-hidden />
          <span>{t('tools.bitsmixer.sheet.emptyPicker')}</span>
        </div>
        {dropFiles && (
          <div className={styles.emptyHintLine}>
            <LuFileDown className={styles.emptyHintGlyph} aria-hidden />
            <span>{t('tools.bitsmixer.sheet.emptyDrop')}</span>
          </div>
        )}
      </div>
    </div>
  );
}
