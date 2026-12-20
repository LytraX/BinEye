/**
 * A path on one line, cut in its middle when there's no room: how it starts and the folder it ends
 * in both stay
 */
import styles from './middle-cut.module.scss';

/** The most of a path's end that is never cut */
const END_MOST = 28;

function endOf(path: string): number {
  const folder = Math.max(
    path.lastIndexOf('/', path.length - 2),
    path.lastIndexOf('\\', path.length - 2)
  );
  if (folder > 0 && path.length - folder <= END_MOST) return folder;
  const chars = [...path];
  return chars.slice(0, -Math.min(END_MOST, Math.floor(chars.length / 2))).join('').length;
}

export function MiddleCut({ text }: { text: string }) {
  const at = endOf(text);
  return (
    <span className={styles.text}>
      <span className={styles.start}>{text.slice(0, at)}</span>
      <span className={styles.end}>{text.slice(at)}</span>
    </span>
  );
}
