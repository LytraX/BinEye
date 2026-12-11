import type { ReactNode } from 'react';
import styles from './settings-page.module.scss';

/** A section's title, at the top of its page */
export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className={styles.sectionTitle}>{children}</h2>;
}

/** A group of rows in a section (Calculator, Sheet, Files): a small header over them */
export function SettingGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className={styles.group}>
      {title && <h3 className={styles.groupTitle}>{title}</h3>}
      <div className={styles.groupRows}>{children}</div>
    </section>
  );
}

/**
 * One setting: its label, a one-line hint under it where it needs words, the control at the right;
 * `note`: a quiet line under the whole row (what the setting implies elsewhere)
 */
export function SettingRow({
  label,
  hint,
  control,
  note,
  id,
}: {
  label: string;
  hint?: string;
  control: ReactNode;
  note?: ReactNode;
  /** `data-setting`, the e2e checks' way in */
  id?: string;
}) {
  return (
    <div className={styles.row} data-setting={id}>
      <div className={styles.rowMain}>
        <div className={styles.rowText}>
          <div className={styles.rowLabel}>{label}</div>
          {hint && <div className={styles.rowHint}>{hint}</div>}
        </div>
        <div className={styles.rowControl}>{control}</div>
      </div>
      {note && <div className={styles.rowNote}>{note}</div>}
    </div>
  );
}

/** The line between two rows */
export function OptionDivider() {
  return <hr className={styles.divider} />;
}

/** One quiet line: a section with nothing to set, a status */
export function QuietLine({ children }: { children: ReactNode }) {
  return <p className={styles.quiet}>{children}</p>;
}
