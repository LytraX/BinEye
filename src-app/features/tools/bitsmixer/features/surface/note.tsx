import type { ReactNode, Ref } from 'react';
import cc from 'classcat';
import { LuInfo, LuLock, LuTriangleAlert } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import styles from './note.module.scss';

/** A status line whose full text is available on hover, including in wrapping layouts. */
export function Note({
  tone,
  lineRef,
  wrap = false,
  hint,
  children,
}: {
  wrap?: boolean;
  tone: 'info' | 'locked' | 'refused' | 'alone';
  hint?: string;
  /** The line a refusal flashes */
  lineRef?: Ref<HTMLSpanElement>;
  children: ReactNode;
}) {
  const Icon = tone === 'refused' ? LuTriangleAlert : tone === 'locked' ? LuLock : LuInfo;
  const hover = hint ?? (typeof children === 'string' ? children : null);
  return (
    <span
      ref={lineRef}
      className={cc([styles.note, wrap && styles.noteWrap, tone === 'refused' && styles.refused])}
      data-bm-breadcrumb-note={tone}
    >
      <Icon className={styles.noteIcon} aria-hidden />
      <span className={styles.noteText}>{children}</span>
      {hover && <HoverHint kind="state" hint={() => hover} placement="bottom" />}
    </span>
  );
}
