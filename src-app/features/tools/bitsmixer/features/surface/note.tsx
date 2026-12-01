import type { ReactNode, Ref } from 'react';
import cc from 'classcat';
import { LuInfo, LuLock, LuTriangleAlert } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import styles from './breadcrumb.module.scss';

export function Note({
  tone,
  lineRef,
  wrap = false,
  children,
}: {
  wrap?: boolean;
  tone: 'info' | 'locked' | 'refused';
  /** The line a refusal flashes */
  lineRef?: Ref<HTMLSpanElement>;
  children: ReactNode;
}) {
  const Icon = tone === 'refused' ? LuTriangleAlert : tone === 'locked' ? LuLock : LuInfo;
  return (
    <span
      ref={lineRef}
      className={cc([styles.note, wrap && styles.noteWrap, tone === 'refused' && styles.refused])}
      data-bm-breadcrumb-note={wrap ? undefined : tone}
    >
      <Icon className={styles.noteIcon} aria-hidden />
      <span className={styles.noteText}>{children}</span>
      {/* Cut when the row is short: the whole line on hover */}
      {!wrap && typeof children === 'string' && (
        <HoverHint hint={() => children} placement="bottom" />
      )}
    </span>
  );
}
