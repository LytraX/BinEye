import { LuChevronDown, LuChevronUp } from 'react-icons/lu';
import styles from './bm-node.module.scss';

export function NodeFold({
  open,
  label,
  summary,
  onToggle,
  id,
}: {
  open: boolean;
  label: string;
  summary?: string;
  onToggle: () => void;
  id?: string;
}) {
  const Chevron = open ? LuChevronUp : LuChevronDown;
  return (
    <button
      type="button"
      className={styles.moreOptions}
      aria-expanded={open}
      data-bm-chain-fold={id}
      onMouseDown={e => e.stopPropagation()}
      onClick={onToggle}
    >
      <Chevron aria-hidden />
      {label}
      {!open && summary && <span className={styles.foldSummary}>{summary}</span>}
    </button>
  );
}
