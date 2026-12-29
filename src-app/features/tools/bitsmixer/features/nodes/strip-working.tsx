import { hintProps } from '@ui/controls/hint-tooltip';
/**
 * A strip's words while its value is on its way. None is while the graph itself ends each engine, and it
 * says that, as the sheet's notice does. `line`: how far it is, where that is known
 */
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { engineProblemWords } from '@/bitsmixer/features/sheets/bitsmixer-sheet/engine-notice';
import { isAboutNodes, useEngineStore } from '@/bitsmixer/stores/engine-store';
import styles from './bm-node.module.scss';

export function StripWorking({ line }: { line?: string }) {
  const { t } = useTranslation();
  const problem = useEngineStore(s => s.problem);
  if (problem?.kind !== 'failing' || isAboutNodes(problem))
    return <span className={styles.stripQuiet}>{line ?? t('tools.bitsmixer.strip.working')}</span>;
  const words = engineProblemWords(t, problem);
  return (
    <span className={cc([styles.stripQuiet, styles.stripStopped])} {...hintProps({ state: words })}>
      {words}
    </span>
  );
}
