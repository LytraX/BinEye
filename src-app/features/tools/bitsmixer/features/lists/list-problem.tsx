/** Why a List's lines aren't there, with a way to read them again */
import { useTranslation } from 'react-i18next';
import styles from '@/bitsmixer/features/input-editor/input-editor.module.scss';
import type { ListLines } from './use-list-lines';

export function ListProblem({ problem, onRetry }: Pick<ListLines, 'problem' | 'onRetry'>) {
  const { t } = useTranslation();
  return (
    <>
      {problem}
      {onRetry && (
        <button type="button" className={styles.retry} onClick={onRetry} data-bm-list-retry>
          {t('tools.bitsmixer.nodes.input.retry')}
        </button>
      )}
    </>
  );
}
