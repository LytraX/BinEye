/**
 * The chip on a wire whose text goes into a `bytes` port as its UTF-8 bytes (task 120 fix 1). Text
 * is UTF-8 inside, so nothing is converted, but the choice is shown rather than hidden
 * (bitsmixer-nodes.md 1.2): the hover says how to pick another encoding.
 */
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import styles from './bitsmixer-sheet.module.scss';

export function Utf8WireChip() {
  const { t } = useTranslation();
  return (
    <span className={styles.utf8Chip} data-bm-utf8-chip>
      {t('tools.bitsmixer.sheet.utf8Chip')}
      <HoverHint hint={() => t('tools.bitsmixer.sheet.utf8Hint')} />
    </span>
  );
}
