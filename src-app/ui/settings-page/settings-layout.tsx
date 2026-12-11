/**
 * A settings-style page (docs/en/architecture/SETTINGS.md, "The screen"): the section list on the
 * left (the page's title, then its groups of sections), the chosen section's page on the right,
 * which scrolls on its own while the list stays put, and the close button (×, "ESC" under it) at
 * the top right. Any page with sections can use it; the app's settings screen is the first.
 */
import { useRef, type ReactNode } from 'react';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { NavList, type NavGroup } from './nav-list';
import styles from './settings-page.module.scss';

export interface SettingsLayoutProps {
  /** The page's title, at the top of the list */
  title: string;
  icon?: ReactNode;
  groups: readonly NavGroup[];
  /** The id of the section shown */
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** The close button's accessible label */
  closeLabel: string;
  /** The chosen section's page */
  children: ReactNode;
}

export function SettingsLayout({
  title,
  icon,
  groups,
  selected,
  onSelect,
  onClose,
  closeLabel,
  children,
}: SettingsLayoutProps) {
  const pane = useRef<HTMLDivElement | null>(null);
  return (
    <div className={styles.page}>
      <nav className={styles.nav} aria-label={title}>
        <div className={styles.navInner}>
          <h1 className={styles.navTitle}>
            {icon && <span className={styles.navTitleIcon}>{icon}</span>}
            {title}
          </h1>
          <NavList groups={groups} selected={selected} onSelect={onSelect} />
        </div>
      </nav>
      <div className={styles.paneFrame}>
        <div ref={pane} className={styles.pane} data-settings-pane>
          <div className={styles.paneBody}>{children}</div>
        </div>
        <FlexyScrollbar
          contentRef={pane}
          orientation="vertical"
          overlay
          visibleWhileScrolling
          wheelToHorizontal={false}
        />
        <div className={styles.close}>
          <button
            type="button"
            className={styles.closeButton}
            aria-label={closeLabel}
            onClick={onClose}
            data-settings-close
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
          <span className={styles.closeKey} aria-hidden>
            ESC
          </span>
        </div>
      </div>
    </div>
  );
}
