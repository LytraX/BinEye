/**
 * A strip of tabs, as an editor's: a controlled component that knows only ids, titles and icons.
 * Its owner gives the tabs, the active one, and gets every request (activate, close, pin, menu).
 * - **Look:** the active tab joins the surface below it. A temporary tab's title is in italics (and its name
 *   says it is temporary). A tab can have a quiet description after its title (what tells two
 *   tabs of one title apart) and a status of its owner's after them. Its hover text (after the
 *   hover delay, and on keyboard focus) is its title, description and note, bounded. Keyboard
 *   focus has its own ring.
 * - **Buttons:** a tab that isn't pinned has its pin and close buttons, shown on hover and on the
 *   active tab; a pinned tab has a pin in place of its close button, always shown, that unpins it
 *   (it closes from its menu, a middle click or Delete). One that can't be pinned has only the close
 *   button.
 * - **Pointer:** a click activates, a double-click renames or pins a temporary tab, a middle click
 *   or the close button closes, a right-click opens the tab's menu (its owner draws it). A press
 *   that moves is a drag, where the owner takes a new order (`onMove`, use-tab-drag.tsx).
 * - **Keys** (a roving focus: one tab in the page's Tab order): Left and Right move between tabs,
 *   Home and End to the first and last, Enter or Space activate, Delete closes, Shift+F10 or the
 *   context menu key open the tab's menu. Ctrl+Shift+Left and Right move the tab itself.
 * - The active tab is scrolled into view when it changes and when an undo, or whatever isn't a move made in
 *   the strip, puts the tabs in another order. It's kept there when the strip gets narrower, unless the
 *   reader has scrolled it out.
 */
import React, {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import cc from 'classcat';
import { LuPin, LuPlus, LuX } from 'react-icons/lu';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import {
  boundedHint,
  HintOverlay,
  HoverHint,
  isCut,
  useHoverOpen,
} from '@ui/controls/hint-tooltip';
import { useEditPopper } from '@ui/edit-popper';
import { FlexyScrollbar, type FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { isElement, ownerWindowOf } from '@ui/owner-window';
import { TabDragLayer } from './tab-drag-layer';
import { TabFace } from './tab-face';
import { lastPlace } from './tab-place';
import { useTabDrag, type TabDropZone } from './use-tab-drag';
import styles from './tab-strip.module.scss';

type DataAttributes = Record<`data-${string}`, string>;
export type TabMenuAnchor = HTMLElement | { x: number; y: number };

export interface TabStripItem {
  id: string;
  title: string;
  color?: string;
  data?: DataAttributes;
  closeData?: DataAttributes;
  icon?: ReactNode;
  /** The one tab a new choice replaces: in italics */
  temporary?: boolean;
  /** A quiet word after the title (a state such as "not connected") */
  note?: string;
  /** Quiet words after the title that tell it from another tab of the same title */
  description?: string;
  /** Drawn after the title and description: the owner's status of what the tab shows */
  status?: ReactNode;
  /** Kept: a pin in place of the close button, that unpins */
  pinned?: boolean;
  /** Kept with nothing to pin: only its close button */
  unpinnable?: boolean;
}

/**
 * A strip whose tabs can be renamed says what's wrong with an empty name. `onRename` answers why it
 * refuses a name (another tab has it), in words: the editor stays open and says it
 */
type RenameProps =
  | { onRename: (id: string, title: string) => string | null; emptyTitleError: string }
  | { onRename?: undefined; emptyTitleError?: string };

export type TabStripProps = RenameProps & {
  tabs: readonly TabStripItem[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose?: (id: string) => void;
  /** Applies a close guard. Call proceed only when the tab may close. */
  confirmClose?: (id: string, proceed: () => void) => void;
  closable?: boolean;
  add?: {
    onClick: () => void;
    label: string;
    ref?: React.Ref<HTMLButtonElement>;
    data?: DataAttributes;
  };
  /** A double-click on the temporary tab, or a tab's pin button */
  onPin?: (id: string) => void;
  /** A pinned tab's pin button */
  onUnpin?: (id: string) => void;
  /** A tab dragged or moved by its keys: its new place among the others. The temporary one stays last */
  onMove?: (id: string, index: number) => void;
  /** Where else than between the strip's own tabs one can be dragged: it's asked for the strip too */
  dropZone?: TabDropZone;
  /** What the tabs are of: another one ends a drag */
  scope?: string;
  /** The tab's menu: at the tab (keys) or at the pointer (right-click) */
  onMenu?: (id: string, at: TabMenuAnchor) => void;
  /** The strip's name for screen readers */
  label: string;
  /** Added to a temporary tab's name for screen readers */
  temporaryLabel?: string;
  closeLabel?: string;
  pinLabel?: string;
  unpinLabel?: string;
  /** The panel the tabs control (`aria-controls`) */
  controls?: string;
  className?: string;
  data?: DataAttributes;
  lead?: ReactNode;
  trail?: ReactNode;
  shown?: boolean;
  size?: 'compact' | 'regular';
  /** The surface immediately beneath the active tab */
  surfaceColor?: string;
  surfaceTextColor?: string;
};

export function TabStrip({
  tabs,
  activeId,
  onActivate,
  onClose,
  confirmClose,
  closable = true,
  onRename,
  emptyTitleError,
  add,
  onPin,
  onUnpin,
  onMove,
  dropZone,
  scope,
  onMenu,
  label,
  temporaryLabel,
  closeLabel,
  pinLabel,
  unpinLabel,
  controls,
  className,
  data,
  lead,
  trail,
  shown = true,
  size = 'compact',
  surfaceColor,
  surfaceTextColor,
}: TabStripProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const scrollbarRef = useRef<FlexyScrollbarHandle>(null);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  /** The tab the button went down on: let go over another one, it closes neither */
  const pressed = useRef<string | null>(null);
  const close = closable ? onClose : undefined;
  // The tab in the page's Tab order: the focused one, else the active one, else the first
  const [focusId, setFocusId] = useState<string | null>(null);
  const tabbable =
    (focusId && tabs.some(t => t.id === focusId) ? focusId : null) ??
    (activeId && tabs.some(t => t.id === activeId) ? activeId : null) ??
    tabs[0]?.id ??
    null;

  const tabEl = (id: string) =>
    listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`) ?? null;

  /** The reader has not scrolled the active tab out */
  const activeInView = useRef(true);
  const revealActive = () => {
    const active = shown && activeId ? tabEl(activeId) : null;
    const list = listRef.current;
    if (!active || !list) return;
    activeInView.current = true;
    // Include the end padding when revealing the last tab so its flare stays in view.
    if (active === list.lastElementChild && list.scrollWidth > list.clientWidth) {
      scrollbarRef.current?.scrollToEnd('instant');
    } else {
      scrollbarRef.current?.ensureVisible(active, { behavior: 'instant' });
    }
  };
  useEffect(revealActive, [activeId, shown]);
  const revealKept = () => {
    if (!drag.isDragging()) revealActive();
  };
  useActiveKeptInView(listRef, activeInView, tabs.length, revealKept);
  const movesOwn = useRef(false);
  useOnReorder(tabs, () => {
    if (!movesOwn.current) revealKept();
  });

  // Restore focus after the owner removes a tab that had focus, including after a confirmation.
  const closingFocusedTab = useRef<string | null>(null);
  useEffect(() => {
    const closing = closingFocusedTab.current;
    if (closing === null || tabs.some(tab => tab.id === closing)) return;
    closingFocusedTab.current = null;
    // The strip's own document: drawn in another window, the focus is there
    const doc = listRef.current?.ownerDocument;
    if (shown && doc && doc.activeElement === doc.body && tabbable !== null) {
      tabEl(tabbable)?.focus();
    }
  }, [tabs, shown, tabbable]);

  const requestClose = (id: string) => {
    if (!close) return;
    const target = tabEl(id);
    const hadFocus = target?.contains(target.ownerDocument.activeElement);
    const proceed = () => {
      if (target !== tabEl(id)) return;
      closingFocusedTab.current = hadFocus ? id : null;
      close(id);
    };
    if (confirmClose) confirmClose(id, proceed);
    else proceed();
  };

  const focusTab = (id: string) => {
    const tab = tabEl(id);
    if (!tab) return;
    tab.focus({ preventScroll: true });
    scrollbarRef.current?.ensureVisible(tab, { behavior: 'instant' });
  };

  /** The focus stays on a tab that moves: a browser takes it from an element put elsewhere */
  const moved = (id: string, change: () => void) => {
    const tab = tabEl(id);
    const hadFocus = tab !== null && tab === tab.ownerDocument.activeElement;
    movesOwn.current = true;
    flushSync(change);
    movesOwn.current = false;
    if (hadFocus) focusTab(id);
  };
  const drag = useTabDrag({
    listRef,
    rowRef,
    tabs,
    scope,
    zone: dropZone,
    onMove,
    apply: moved,
  });
  const draggedTab = drag.dragged && tabs.find(tab => tab.id === drag.dragged?.id);

  const moveBy = (at: number, step: -1 | 1) => {
    const tab = tabs[at];
    const to = at + step;
    const others = tabs.filter(other => other !== tab);
    if (to >= 0 && to <= lastPlace(tab, others)) moved(tab.id, () => onMove?.(tab.id, to));
  };

  const rename = (tab: TabStripItem, anchorEl: HTMLElement) => {
    if (!onRename) return;
    openEditPopper({
      anchorEl,
      defaultValue: tab.title,
      takesOnLeave: true,
      onConfirm: value => {
        const title = value.trim();
        if (!title) return { valid: false, error: emptyTitleError };
        if (title === tab.title) return;
        const error = onRename(tab.id, title);
        if (error !== null) return { valid: false, error };
      },
      onClose: closeEditPopper,
    });
  };

  const onKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (e.target !== e.currentTarget) return;
    const i = tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    let handled = true;
    if (onMove && isShortcut(e, 'tab.left')) {
      moveBy(i, -1);
    } else if (onMove && isShortcut(e, 'tab.right')) {
      moveBy(i, 1);
    } else if (e.key === 'ArrowLeft') {
      if (i > 0) focusTab(tabs[i - 1].id);
    } else if (e.key === 'ArrowRight') {
      if (i < tabs.length - 1) focusTab(tabs[i + 1].id);
    } else if (e.key === 'Home') {
      focusTab(tabs[0].id);
    } else if (e.key === 'End') {
      focusTab(tabs[tabs.length - 1].id);
    } else if (e.key === 'Enter' || e.key === ' ') {
      onActivate(id);
    } else if (e.key === 'Delete' && close) {
      requestClose(id);
    } else if (onMenu && isShortcut(e, 'menu.open')) {
      onMenu(id, e.currentTarget as HTMLElement);
    } else {
      handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div
      {...data}
      ref={rowRef}
      hidden={!shown}
      className={cc([styles.row, size === 'regular' && styles.regular, className])}
      style={
        {
          '--tab-strip-surface': surfaceColor,
          '--tab-strip-surface-text': surfaceTextColor,
        } as CSSProperties
      }
    >
      {lead}
      <div className={cc([styles.stripBox, add && styles.fit])}>
        <div
          ref={listRef}
          role="tablist"
          aria-label={label}
          aria-orientation="horizontal"
          className={styles.strip}
          data-tab-strip
        >
          {tabs.map(tab => {
            const active = tab.id === activeId;
            return (
              <div
                key={tab.id}
                {...tab.data}
                role="tab"
                tabIndex={tab.id === tabbable ? 0 : -1}
                aria-selected={active}
                aria-controls={controls}
                aria-label={[tab.title, tab.description, tab.temporary ? temporaryLabel : undefined]
                  .filter(Boolean)
                  .join(', ')}
                className={cc([
                  styles.tab,
                  active && styles.active,
                  tab.temporary && styles.temporary,
                  tab.color && styles.accent,
                  tab === draggedTab && styles.dragged,
                ])}
                style={{ '--tab-accent': tab.color } as CSSProperties}
                data-tab-id={tab.id}
                data-tab-temporary={tab.temporary ? '' : undefined}
                data-tab-pinned={tab.pinned ? '' : undefined}
                data-tab-dragged={tab === draggedTab ? '' : undefined}
                onFocus={() => setFocusId(tab.id)}
                onMouseDownCapture={() => {
                  pressed.current = tab.id;
                }}
                onMouseDown={e => {
                  // The middle button closes; its press mustn't start the browser's autoscroll
                  if (e.button === 1 && close) e.preventDefault();
                  drag.press(e, tab.id);
                }}
                onMouseUp={e => {
                  if (e.button === 1 && pressed.current === tab.id) requestClose(tab.id);
                }}
                onClick={e => {
                  if (e.button === 0) onActivate(tab.id);
                }}
                onDoubleClick={e => {
                  if (tab.temporary && onPin) onPin(tab.id);
                  else rename(tab, e.currentTarget);
                }}
                onContextMenu={e => {
                  // On a Mac, Ctrl and a press open the menu with the button still down
                  drag.giveUp();
                  if (!onMenu) return;
                  e.preventDefault();
                  onMenu(tab.id, { x: e.clientX, y: e.clientY });
                }}
                onKeyDown={e => onKeyDown(e, tab.id)}
              >
                <TabFace tab={tab} />
                {tab.note && (
                  <span className={styles.note} data-tab-text>
                    {tab.note}
                  </span>
                )}
                {tab.status && (
                  <span className={styles.status} data-tab-status>
                    {tab.status}
                  </span>
                )}
                {tab.pinned
                  ? onUnpin && (
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={unpinLabel}
                        className={cc([styles.button, styles.shown])}
                        data-tab-unpin
                        onMouseDown={e => e.stopPropagation()}
                        onDoubleClick={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation();
                          onUnpin(tab.id);
                        }}
                      >
                        <LuPin />
                        <HoverHint kind="help" hint={() => unpinLabel ?? null} />
                      </span>
                    )
                  : onPin &&
                    !tab.unpinnable && (
                      <span
                        role="button"
                        tabIndex={-1}
                        aria-label={pinLabel}
                        className={styles.button}
                        data-tab-pin
                        onMouseDown={e => e.stopPropagation()}
                        onDoubleClick={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation();
                          onPin(tab.id);
                        }}
                      >
                        <LuPin />
                        <HoverHint kind="help" hint={() => pinLabel ?? null} />
                      </span>
                    )}
                {!tab.pinned && close && (
                  <span
                    {...tab.closeData}
                    role="button"
                    tabIndex={-1}
                    aria-label={closeLabel}
                    className={styles.button}
                    data-tab-close
                    onMouseDown={e => e.stopPropagation()}
                    onDoubleClick={e => e.stopPropagation()}
                    onClick={e => {
                      e.stopPropagation();
                      requestClose(tab.id);
                    }}
                  >
                    <LuX />
                  </span>
                )}
                <TabHint
                  text={[tab.title, tab.description, tab.note].filter(Boolean).join(' · ')}
                />
              </div>
            );
          })}
        </div>
        {/* A thin bar over the tabs' bottom edge, taking no height: on hover and while scrolling */}
        <FlexyScrollbar
          ref={scrollbarRef}
          contentRef={listRef}
          orientation="horizontal"
          size={4}
          visibleOnHover
          visibleWhileScrolling
          overlay
          backgroundColor="transparent"
        />
      </div>
      {add && (
        <button
          {...add.data}
          type="button"
          className={styles.add}
          ref={add.ref}
          aria-label={add.label}
          onClick={add.onClick}
        >
          <LuPlus />
          <HoverHint kind="help" hint={() => add.label} />
        </button>
      )}
      {trail}
      {drag.dragged && draggedTab && (
        <TabDragLayer dragged={drag.dragged} tab={draggedTab} ghostRef={drag.ghostRef} />
      )}
    </div>
  );
}

/** The active tab in view stays so while the strip gets narrower, and as tabs come and go */
function useActiveKeptInView(
  listRef: RefObject<HTMLElement | null>,
  inView: RefObject<boolean>,
  tabs: number,
  reveal: () => void
) {
  const latest = useRef(reveal);
  latest.current = reveal;
  useEffect(() => {
    if (inView.current) latest.current();
  }, [inView, tabs]);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const win = ownerWindowOf(list);
    if (typeof win.ResizeObserver === 'undefined') return;
    let width = list.clientWidth;
    const look = () => {
      const active = list.querySelector('[role="tab"][aria-selected="true"]');
      if (!active) return;
      const [tab, box] = [active.getBoundingClientRect(), list.getBoundingClientRect()];
      const there = Math.min(tab.right, box.right) - Math.max(tab.left, box.left);
      inView.current = there >= Math.min(tab.width, box.width) / 2;
    };
    const onScroll = () => {
      // Narrower by now, before the observer said so: where the tab is says nothing of the reader
      if (list.clientWidth >= width) look();
    };
    const observer = new win.ResizeObserver(() => {
      const { clientWidth } = list;
      // Hidden: it comes back with the width it had, or another
      if (clientWidth === 0) return;
      const narrower = clientWidth < width;
      width = clientWidth;
      if (!narrower) look();
      else if (inView.current) latest.current();
    });
    list.addEventListener('scroll', onScroll);
    observer.observe(list);
    return () => {
      list.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, [listRef, inView]);
}

/** Runs when the tabs that were there have another order, not as tabs come and go */
function useOnReorder(tabs: readonly { id: string }[], onReorder: () => void) {
  const last = useRef<string[]>([]);
  useLayoutEffect(() => {
    const now = tabs.map(tab => tab.id);
    const were = last.current.filter(id => now.includes(id));
    const kept = now.filter(id => last.current.includes(id));
    last.current = now;
    if (kept.some((id, i) => id !== were[i])) onReorder();
  });
}

/** The parts of a tab with hover texts of their own: its pin, close and status */
const OWN_HINT = '[role="button"], [data-tab-status]';

/**
 * A tab's hover text: its title, description and note read whole, after the hover delay and on
 * the tab's keyboard focus, below the tab. Only while one of them is cut, and not while the
 * pointer is on a part of the tab with a hover text of its own (one hover text at a time)
 */
function TabHint({ text }: { text: string }) {
  const marker = useRef<HTMLSpanElement | null>(null);
  const open = useHoverOpen(marker, { kind: 'state', focus: true, closeOnPress: true });
  const [onOwn, setOnOwn] = useState(false);
  useEffect(() => {
    const tab = marker.current?.parentElement;
    if (!tab) return;
    const over = (e: MouseEvent) =>
      setOnOwn(isElement(e.target) && e.target.closest(OWN_HINT) !== null);
    const left = () => setOnOwn(false);
    tab.addEventListener('mouseover', over);
    tab.addEventListener('mouseleave', left);
    return () => {
      tab.removeEventListener('mouseover', over);
      tab.removeEventListener('mouseleave', left);
    };
  }, []);
  const tab = marker.current?.parentElement;
  const cut =
    open && !!tab && [...tab.querySelectorAll<HTMLElement>('[data-tab-text]')].some(isCut);
  return (
    <>
      <span ref={marker} hidden />
      {cut && !onOwn && (
        <HintOverlay kind="state" text={boundedHint(text)} placement="bottom" anchor={tab} />
      )}
    </>
  );
}
