import { useCallback, useId, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { LuX } from 'react-icons/lu';
import type { Instance } from '@popperjs/core';
import { layers, MenuLayer } from '@ui/layers';
import { useMenuTrigger } from '@ui/menu/use-menu-trigger';
import { isElement, ownerWindowOf } from '@ui/owner-window';
import { Popover } from './popover';
import { observeRowAnchor } from './row-anchor';
import styles from './value-popover.module.scss';

export function ValuePopover({
  anchor,
  position,
  triggerEl,
  title,
  closeLabel,
  onClose,
  restoreFocus,
  className,
  placement = 'bottom-end',
  actions,
  children,
}: {
  anchor: HTMLElement;
  position?: () => DOMRectReadOnly | null;
  triggerEl?: HTMLElement;
  title: string;
  closeLabel: string;
  onClose: () => void;
  restoreFocus?: () => void;
  className?: string;
  placement?: 'bottom-start' | 'bottom-end';
  /** Beside its close button */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const popper = useRef<Instance>(null);
  const anchorEl = useMemo(
    () =>
      position
        ? {
            contextElement: anchor,
            getBoundingClientRect: () => position() ?? anchor.getBoundingClientRect(),
          }
        : anchor,
    [anchor, position]
  );
  const attach = useCallback((element: HTMLDivElement | null) => {
    box.current = element;
    element?.focus({ preventScroll: true });
  }, []);
  // The window the anchor is in, where the reader works with the popover
  const win = ownerWindowOf(anchor);
  const close = () => {
    onClose();
    win.requestAnimationFrame(() => {
      const doc = win.document;
      if (doc.activeElement && doc.activeElement !== doc.body) return;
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
    if (!position) return;
    const update = () => {
      if (position()) void popper.current?.update();
      else handlers.current();
    };
    update();
    return observeRowAnchor(anchor, update);
  }, [anchor, position]);
  useLayoutEffect(() => {
    let pressedOutside: PointerEvent | null = null;
    let dismissFrame = 0;
    const modal = '.MuiModal-root, [aria-modal="true"]';
    const listbox = '[data-value-popover-listbox], [role="menu"]';
    const ignoresPress = (target: EventTarget | null) =>
      isElement(target) &&
      (box.current?.contains(target) ||
        triggerEl?.contains(target) ||
        target.closest(listbox) ||
        target.closest('[data-keep-value-popover]') ||
        target.closest(modal));
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // An open menu of its own is closed first
      if (win.document.querySelector('[data-menu-root]')) return;
      if (isElement(e.target) && e.target.closest(`${modal}, ${listbox}`)) return;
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
        win.cancelAnimationFrame(dismissFrame);
        // The click can open a modal. Let it take the focus while the reader stays beneath it.
        dismissFrame = win.requestAnimationFrame(() => {
          if (!win.document.activeElement?.closest(modal)) handlers.current();
        });
      }
      pressedOutside = null;
    };
    win.addEventListener('keydown', key, true);
    win.addEventListener('pointerdown', down, true);
    win.addEventListener('pointerup', up, true);
    return () => {
      win.cancelAnimationFrame(dismissFrame);
      win.removeEventListener('keydown', key, true);
      win.removeEventListener('pointerdown', down, true);
      win.removeEventListener('pointerup', up, true);
    };
  }, [triggerEl, win]);
  return (
    <Popover
      open
      anchorEl={anchorEl}
      popperRef={popper}
      placement={placement}
      onDismiss={onClose}
      slotProps={{ root: { style: { zIndex: layers.valuePopover } } }}
    >
      <div
        ref={attach}
        className={className ? styles.surface + ' ' + className : styles.surface}
        role="dialog"
        data-value-popover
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
          {actions}
          <button type="button" className={styles.close} aria-label={closeLabel} onClick={close}>
            <LuX />
          </button>
        </header>
        <MenuLayer.Provider value={layers.valuePopoverListbox}>{children}</MenuLayer.Provider>
      </div>
    </Popover>
  );
}
