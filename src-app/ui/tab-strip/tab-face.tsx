import type { TabStripItem } from './tab-strip';
import styles from './tab-strip.module.scss';

/** What tells a tab from the others: its icon, title and description */
export function TabFace({ tab }: { tab: TabStripItem }) {
  return (
    <>
      {tab.icon && (
        <span className={styles.icon} aria-hidden>
          {tab.icon}
        </span>
      )}
      <span className={styles.title} data-tab-text>
        {tab.title}
      </span>
      {tab.description && (
        <span className={styles.description} data-tab-description data-tab-text>
          {tab.description}
        </span>
      )}
    </>
  );
}
