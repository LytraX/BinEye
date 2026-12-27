/**
 * A strip's words while its value is on its way; once the engine stopped twice in a row none is, and it
 * says that, as the sheet's notice does.
 */
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { engineProblemWords } from '@/bitsmixer/features/sheets/bitsmixer-sheet/engine-notice';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import styles from './bm-node.module.scss';

export function StripWorking() {
  const { t } = useTranslation();
  const problem = useEngineStore(s => s.problem);
  if (problem?.kind !== 'failing')
    return <span className={styles.stripQuiet}>{t('tools.bitsmixer.strip.working')}</span>;
  const words = engineProblemWords(t, problem);
  return (
    <span className={cc([styles.stripQuiet, styles.stripStopped])} title={words}>
      {words}
    </span>
  );
}
