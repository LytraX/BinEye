/**
 * A question or a note in a source's popover.
 */
import styles from './status.module.scss';

/** A question in the popover (the links' Allow, 7.1) or a note, with its buttons */
export function Answer({
  text,
  alert,
  yes,
  no,
  onYes,
  onNo,
  busy,
}: {
  text: string;
  alert?: boolean;
  yes?: string;
  no?: string;
  onYes?: () => void;
  onNo?: () => void;
  busy?: boolean;
}) {
  return (
    <div className={styles.answer} data-bm-source-answer>
      <div className={alert ? styles.locationFailure : styles.answerText}>{text}</div>
      {(yes || no) && (
        <div className={styles.answerActions}>
          {yes && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-answer-action="yes"
              disabled={busy}
              onClick={onYes}
            >
              {yes}
            </button>
          )}
          {no && (
            <button
              type="button"
              className={styles.action}
              data-bm-source-answer-action="no"
              disabled={busy}
              onClick={onNo}
            >
              {no}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
