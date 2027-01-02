/** A word of a node's line with a list of its own, on hover and by a press */
import { useEffect, useRef, type HTMLAttributes, type ReactNode } from 'react';
import cc from 'classcat';
import { Popover } from '@ui/popover/popover';
import styles from './bm-node.module.scss';

type Marks = Record<`data-${string}`, string | number | boolean>;

interface HoverNoteProps extends Pick<HTMLAttributes<HTMLElement>, 'className'> {
  /** The word itself */
  label: ReactNode;
  title: string;
  isOpen: boolean;
  onOpen: (isOpen: boolean) => void;
  listClassName?: string;
  marks: Marks;
  listMarks: Marks;
  children: ReactNode;
}

const SHOW_MS = 250;
/** Long enough to go over to the list */
const HIDE_MS = 200;

export function HoverNote({
  label,
  title,
  isOpen,
  onOpen,
  className = styles.stripNote,
  listClassName,
  marks,
  listMarks,
  children,
}: HoverNoteProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const later = (next: boolean, ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onOpen(next), ms);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const hover = {
    onPointerEnter: () => later(true, SHOW_MS),
    onPointerLeave: () => later(false, HIDE_MS),
    onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  };
  return (
    <>
      <span
        {...hover}
        {...marks}
        ref={anchor}
        className={className}
        role="button"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => {
          clearTimeout(timer.current);
          onOpen(true);
        }}
      >
        {label}
      </span>
      {isOpen && anchor.current && (
        <Popover
          onDismiss={() => onOpen(false)}
          open
          anchorEl={anchor.current}
          placement="bottom-start"
          className={styles.notePopper}
          modifiers={[{ name: 'offset', options: { offset: [0, 6] } }]}
        >
          <div
            {...hover}
            {...listMarks}
            className={cc([styles.noteList, listClassName])}
            role="dialog"
            aria-label={title}
            onWheel={e => e.stopPropagation()}
          >
            <div className={styles.noteTitle}>{title}</div>
            {children}
          </div>
        </Popover>
      )}
    </>
  );
}
