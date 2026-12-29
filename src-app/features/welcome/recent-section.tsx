/** The documents opened or saved last (docs/en/architecture/START_SCREEN.md, "Recent documents") */
import { useEffect, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { MiddleCut } from '@ui/controls/middle-cut/middle-cut';
import { freshRecentList, lookForRecent, useRecentList } from '@features/recent/recent-documents';
import { useRecentRow } from '@features/recent/recent-row';
import { useOpenRecent } from '@features/recent/use-open-recent';
import { toolIcon } from './kind-appearance';
import styles from './welcome.module.scss';

const FIRST = 5;

export function RecentSection() {
  const { t } = useTranslation();
  const { documents } = useRecentList();
  const rowOf = useRecentRow();
  const open = useOpenRecent();
  const [all, setAll] = useState(false);
  // After the rows show: nothing waits for a folder that sleeps
  useEffect(() => void lookForRecent(freshRecentList().documents), []);
  if (!documents.length) return null;

  return (
    <section aria-labelledby="start-recent" data-start-recent="">
      <div className={styles.sectionHead}>
        <h2 id="start-recent">{t('ui.recent.title')}</h2>
        {!all && documents.length > FIRST && (
          <button
            type="button"
            className={styles.showAll}
            data-recent-all=""
            onClick={() => setAll(true)}
          >
            {t('ui.recent.showAll')}
          </button>
        )}
      </div>
      <div className={styles.recent}>
        {documents.slice(0, all ? undefined : FIRST).map(document => {
          const { name, folder, when, missing } = rowOf(document);
          const Icon = toolIcon[document.tool];
          return (
            <button
              key={document.id}
              type="button"
              className={cc([styles.recentRow, missing && styles.missing])}
              data-recent={document.id}
              onClick={() => void open(document)}
            >
              <Icon className={styles.recentIcon} aria-hidden />
              <span className={styles.recentName}>{name}</span>
              <span className={styles.recentFolder}>
                <MiddleCut text={folder} />
              </span>
              <span className={styles.recentWhen}>{when}</span>
              <HoverHint kind="state" hint={() => document.path} placement="top" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
