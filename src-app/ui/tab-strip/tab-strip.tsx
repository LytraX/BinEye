/**
 * A strip of tabs, as an editor's: a controlled component that knows only ids, titles and icons.
 * Its owner gives the tabs, the active one, and gets every request (activate, close, pin, menu).
 * - **Look:** the active tab is underlined; a temporary tab's title is in italics (and its name
 *   says it is temporary). A tab can have a quiet description after its title (what tells two
 *   tabs of one title apart) and a status of its owner's after them. Its hover text (after the
 *   hover delay, and on keyboard focus) is its title, description and note, bounded. Keyboard
 *   focus has its own ring, apart from the active underline.
 * - **Buttons:** a tab that isn't pinned has its pin and close buttons, shown on hover and on the
 *   active tab; a pinned tab has a pin in place of its close button, always shown, that unpins it
 *   (it closes from its menu, a middle click or Delete).
 * - **Pointer:** a click activates, a double-click on the temporary tab pins it, a middle click
 *   or the close button closes, a right-click opens the tab's menu (its owner draws it).
 * - **Keys** (a roving focus: one tab in the page's Tab order): Left and Right move between tabs,
 *   Home and End to the first and last, Enter or Space activate, Delete closes, Shift+F10 or the
 *   context menu key open the tab's menu.
 * - The active tab is scrolled into view when it changes.
 */
import React, { ReactNode, useEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { LuPin, LuX } from 'react-icons/lu';
import {
  boundedHint,
  HintOverlay,
  HoverHint,
  isCut,
  useHoverOpen,
} from '@ui/controls/hint-tooltip';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import styles from './tab-strip.module.scss';

export interface TabStripItem {
  id: string;
  title: string;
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
}

export interface TabStripProps {
  tabs: readonly TabStripItem[];
  activeId: string | null;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** A double-click on the temporary tab, or a tab's pin button */
  onPin?: (id: string) => void;
  /** A pinned tab's pin button */
  onUnpin?: (id: string) => void;
  /** The tab's menu: at the tab (keys) or at the pointer (right-click) */
  onMenu?: (id: string, at: HTMLElement | { x: number; y: number }) => void;
  /** The strip's name for screen readers */
  label: string;
  /** Added to a temporary tab's name for screen readers */
  temporaryLabel: string;
  closeLabel: string;
  pinLabel?: string;
  unpinLabel?: string;
  /** The panel the tabs control (`aria-controls`) */
  controls?: string;
  className?: string;
}

export function TabStrip({
  tabs,
  activeId,
  onActivate,
  onClose,
  onPin,
  onUnpin,
  onMenu,
  label,
  temporaryLabel,
  closeLabel,
  pinLabel,
  unpinLabel,
  controls,
  className,
}: TabStripProps) {
  const listRef = useRef<HTMLDivElement>(null);
  // The tab in the page's Tab order: the focused one, else the active one, else the first
  const [focusId, setFocusId] = useState<string | null>(null);
  const tabbable =
    (focusId && tabs.some(t => t.id === focusId) ? focusId : null) ??
    (activeId && tabs.some(t => t.id === activeId) ? activeId : null) ??
    tabs[0]?.id ??
    null;

  const tabEl = (id: string) =>
    listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`) ?? null;

  useEffect(() => {
    if (!activeId) return;
    tabEl(activeId)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);

  // A closed tab that had focus: focus goes to the tab now active, so the keys keep working
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!hadFocus.current) return;
    if (listRef.current?.contains(document.activeElement)) return;
    hadFocus.current = false;
    if (activeId) tabEl(activeId)?.focus();
  }, [tabs, activeId]);

  const focusTab = (id: string) => {
    setFocusId(id);
    tabEl(id)?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, id: string) => {
    const i = tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    let handled = true;
    if (e.key === 'ArrowLeft') {
      if (i > 0) focusTab(tabs[i - 1].id);
    } else if (e.key === 'ArrowRight') {
      if (i < tabs.length - 1) focusTab(tabs[i + 1].id);
    } else if (e.key === 'Home') {
      focusTab(tabs[0].id);
    } else if (e.key === 'End') {
      focusTab(tabs[tabs.length - 1].id);
    } else if (e.key === 'Enter' || e.key === ' ') {
      onActivate(id);
    } else if (e.key === 'Delete') {
      hadFocus.current = true;
      onClose(id);
    } else if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
      onMenu?.(id, e.currentTarget as HTMLElement);
    } else {
      handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div className={cc([styles.stripBox, className])}>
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
                tab.pinned && styles.pinned,
              ])}
              data-tab-id={tab.id}
              data-tab-temporary={tab.temporary ? '' : undefined}
              data-side-panel-focus={active ? '' : undefined}
              data-tab-pinned={tab.pinned ? '' : undefined}
              onFocus={() => setFocusId(tab.id)}
              onMouseDown={e => {
                // The middle button closes; its press mustn't start the browser's autoscroll
                if (e.button === 1) e.preventDefault();
              }}
              onMouseUp={e => {
                if (e.button === 1) onClose(tab.id);
              }}
              onClick={e => {
                if (e.button === 0) onActivate(tab.id);
              }}
              onDoubleClick={() => {
                if (tab.temporary) onPin?.(tab.id);
              }}
              onContextMenu={e => {
                if (!onMenu) return;
                e.preventDefault();
                onMenu(tab.id, { x: e.clientX, y: e.clientY });
              }}
              onKeyDown={e => onKeyDown(e, tab.id)}
            >
              {tab.icon && (
                <span className={styles.icon} aria-hidden>
                  {tab.icon}
                </span>
              )}
              <span className={styles.title} data-tab-text>
                {tab.title}
              </span>
              {tab.description && (
                <span className={styles.description} data-tab-description data-tab-text>
                  {tab.description}
                </span>
              )}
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
                      className={cc([styles.button, styles.pin, styles.shown])}
                      data-tab-unpin
                      onMouseDown={e => e.stopPropagation()}
                      onDoubleClick={e => e.stopPropagation()}
                      onClick={e => {
                        e.stopPropagation();
                        onUnpin(tab.id);
                      }}
                    >
                      <LuPin />
                      <HoverHint hint={() => unpinLabel ?? null} />
                    </span>
                  )
                : onPin && (
                    <span
                      role="button"
                      tabIndex={-1}
                      aria-label={pinLabel}
                      className={cc([styles.button, styles.pin])}
                      data-tab-pin
                      onMouseDown={e => e.stopPropagation()}
                      onDoubleClick={e => e.stopPropagation()}
                      onClick={e => {
                        e.stopPropagation();
                        onPin(tab.id);
                      }}
                    >
                      <LuPin />
                      <HoverHint hint={() => pinLabel ?? null} />
                    </span>
                  )}
              {!tab.pinned && (
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label={closeLabel}
                  className={styles.button}
                  data-tab-close
                  onMouseDown={e => e.stopPropagation()}
                  onDoubleClick={e => e.stopPropagation()}
                  onClick={e => {
                    e.stopPropagation();
                    hadFocus.current = listRef.current?.contains(document.activeElement) ?? false;
                    onClose(tab.id);
                  }}
                >
                  <LuX />
                  <HoverHint hint={() => closeLabel} />
                </span>
              )}
              <TabHint text={[tab.title, tab.description, tab.note].filter(Boolean).join(' · ')} />
            </div>
          );
        })}
      </div>
      {/* A thin bar over the tabs' bottom edge, taking no height: on hover and while scrolling */}
      <FlexyScrollbar
        contentRef={listRef}
        orientation="horizontal"
        size={4}
        visibleOnHover
        visibleWhileScrolling
        overlay
        backgroundColor="transparent"
      />
    </div>
  );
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
  const open = useHoverOpen(marker, { focus: true, closeOnPress: true });
  const [onOwn, setOnOwn] = useState(false);
  useEffect(() => {
    const tab = marker.current?.parentElement;
    if (!tab) return;
    const over = (e: MouseEvent) =>
      setOnOwn(e.target instanceof Element && e.target.closest(OWN_HINT) !== null);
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
      {cut && !onOwn && <HintOverlay text={boundedHint(text)} placement="bottom" />}
    </>
  );
}
