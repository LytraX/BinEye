import { useCallback, useId, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { LuX } from 'react-icons/lu';
import { Popover } from './popover';
import styles from './value-popover.module.scss';

export const VALUE_POPOVER_LAYER = 1600;

export function ValuePopover({
  anchor,
  position,
  title,
  closeLabel,
  onClose,
  restoreFocus,
  children,
}: {
  anchor: HTMLElement;
  position?: DOMRectReadOnly;
  title: string;
  closeLabel: string;
  onClose: () => void;
  restoreFocus?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const anchorEl = useMemo(
    () => (position ? { contextElement: anchor, getBoundingClientRect: () => position } : anchor),
    [anchor, position]
  );
  const attach = useCallback((element: HTMLDivElement | null) => {
    box.current = element;
    element?.focus({ preventScroll: true });
  }, []);
  const close = () => {
    onClose();
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      if (restoreFocus) restoreFocus();
      else if (anchor.isConnected) anchor.focus({ preventScroll: true });
    });
  };
  const handlers = useRef(close);
  useLayoutEffect(() => {
    handlers.current = close;
  });
  useLayoutEffect(() => {
    let pressedOutside = false;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      handlers.current();
    };
    const down = (e: PointerEvent) => {
      pressedOutside = !!box.current && !box.current.contains(e.target as Node);
    };
    const up = (e: PointerEvent) => {
      if (pressedOutside && box.current && !box.current.contains(e.target as Node))
        handlers.current();
      pressedOutside = false;
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
    };
  }, []);
  return (
    <Popover
      open
      anchorEl={anchorEl}
      placement="bottom-end"
      onDismiss={onClose}
      slotProps={{ root: { style: { zIndex: VALUE_POPOVER_LAYER } } }}
    >
      <div
        ref={attach}
        className={styles.surface}
        role="dialog"
        aria-labelledby={id}
        tabIndex={-1}
        onKeyDown={e => e.stopPropagation()}
        onPointerDown={e => e.stopPropagation()}
        onMouseDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()}
        onWheel={e => e.stopPropagation()}
      >
        <header className={styles.header}>
          <strong id={id}>{title}</strong>
          <button type="button" className={styles.close} aria-label={closeLabel} onClick={close}>
            <LuX />
          </button>
        </header>
        {children}
      </div>
    </Popover>
  );
}
