import { useCallback, useId, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { LuX } from 'react-icons/lu';
import type { Instance } from '@popperjs/core';
import { HintLayer, layers } from '@ui/layers';
import { useMenuTrigger } from '@ui/menu/use-menu-trigger';
import { Popover } from './popover';
import styles from './value-popover.module.scss';

export function ValuePopover({
  anchor,
  position,
  triggerEl,
  title,
  closeLabel,
  onClose,
  restoreFocus,
  children,
}: {
  anchor: HTMLElement;
  position?: () => DOMRectReadOnly;
  triggerEl?: HTMLElement;
  title: string;
  closeLabel: string;
  onClose: () => void;
  restoreFocus?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const popper = useRef<Instance>(null);
  const anchorEl = useMemo(
    () => (position ? { contextElement: anchor, getBoundingClientRect: position } : anchor),
    [anchor, position]
  );
  useLayoutEffect(() => {
    if (!position) return;
    let frame = 0;
    let previous = position();
    // Canvas transforms and layout shifts can move an anchor without firing a scroll or resize.
    const track = () => {
      const current = position();
      if (
        current.x !== previous.x ||
        current.y !== previous.y ||
        current.width !== previous.width ||
        current.height !== previous.height
      ) {
        previous = current;
        void popper.current?.update();
      }
      frame = requestAnimationFrame(track);
    };
    frame = requestAnimationFrame(track);
    return () => cancelAnimationFrame(frame);
  }, [position]);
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
  useMenuTrigger(triggerEl, close);
  const handlers = useRef(close);
  useLayoutEffect(() => {
    handlers.current = close;
  });
  useLayoutEffect(() => {
    let pressedOutside: PointerEvent | null = null;
    let dismissFrame = 0;
    const modal = '.MuiModal-root, [aria-modal="true"]';
    const ignoresPress = (target: EventTarget | null) =>
      target instanceof Element &&
      (box.current?.contains(target) ||
        triggerEl?.contains(target) ||
        target.closest('[data-keep-value-popover]') ||
        target.closest(modal));
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target instanceof Element && e.target.closest(modal))) return;
      e.preventDefault();
      e.stopPropagation();
      handlers.current();
    };
    const down = (e: PointerEvent) => {
      pressedOutside = !ignoresPress(e.target) ? e : null;
    };
    const up = (e: PointerEvent) => {
      if (
        pressedOutside &&
        pressedOutside.pointerId === e.pointerId &&
        Math.hypot(e.clientX - pressedOutside.clientX, e.clientY - pressedOutside.clientY) < 5 &&
        !ignoresPress(e.target)
      ) {
        cancelAnimationFrame(dismissFrame);
        // The click can open a modal. Let it take the focus while the reader stays beneath it.
        dismissFrame = requestAnimationFrame(() => {
          if (!document.activeElement?.closest(modal)) handlers.current();
        });
      }
      pressedOutside = null;
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    return () => {
      cancelAnimationFrame(dismissFrame);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
    };
  }, [triggerEl]);
  return (
    <Popover
      open
      anchorEl={anchorEl}
      popperRef={popper}
      placement="bottom-end"
      onDismiss={onClose}
      slotProps={{ root: { style: { zIndex: layers.valuePopover } } }}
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
        <HintLayer.Provider value={layers.tooltip}>{children}</HintLayer.Provider>
      </div>
    </Popover>
  );
}
