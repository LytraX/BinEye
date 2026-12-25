/**
 * What a sidebar's own window holds (node-canvas/README.md, "Panes"): one pane that fills it, or up to
 * four in a row or a column, each a strip with its active tab's view and its lock.
 * - **The sizes** are the style sheet's, from the panes' shares and their least size, so a window
 *   being resized is laid out with it. The splitter between two panes changes the shares.
 * - **A tab dragged** over the panes goes to another one, or to a new one at an edge (pane-drop.tsx).
 * - **In the page** the panes stand in the order they were made, and the style sheet's `order` puts them
 *   where they are seen: an element put elsewhere in the page loses its scroll and its focus.
 *   pane-tab-order.ts has Tab go through them as they are seen.
 * - **The pane in use** is the last one clicked or focused. While there's another, the tabs of the
 *   rest are quieter.
 */
import {
  memo,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuX } from 'react-icons/lu';
import { Splitter } from '@ui/controls/splitter';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import type { TabDropZone } from '@ui/tab-strip';
import { ownerWindowOf } from '@ui/owner-window';
import { useOpenTabs, useSidebarParts, type MonitorSidebarParts } from './monitor-sidebar';
import {
  equalLayout,
  PANE_LEAST,
  PANES_MAX,
  panesFit,
  paneSizes,
  resizedLayout,
  type PaneLayout,
} from './panes';
import { usePaneDrop } from './pane-drop';
import { usePaneTabOrder } from './pane-tab-order';
import { useSidebar } from './sidebar-store';
import styles from './monitor-sidebar.module.scss';

interface Size {
  width: number;
  height: number;
}

/** The sidebar in a column that fills its box, as a window of its own shows it */
export function MonitorSidebarColumn<Mode extends string>({
  className,
  children,
  ...parts
}: MonitorSidebarParts<Mode> & { className?: string; children?: ReactNode }) {
  const { tabs } = parts;
  const { t } = useTranslation();
  const layout = useSidebar(tabs, s => s.layout);
  const inUse = useSidebar(tabs, s => s.inUse);
  const column = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const size = useSize(box);
  useOpenTabs(parts);
  const onKeyDown = usePaneTabOrder(column, box);
  useFocusOfGone(box, layout, inUse);
  const { zone, overlay } = usePaneDrop(box, tabs);
  const { panes, stacked } = layout;
  const sizes = paneSizes(layout, stacked ? size.height : size.width);
  /** A pane made later has a higher number, so one that's there is never put elsewhere */
  const asMade = panes.map((pane, at) => ({ pane, at })).sort((a, b) => a.pane.id - b.pane.id);
  /** Why there can't be another pane in a direction */
  const refusal = (down: boolean) => {
    if (panes.length === PANES_MAX) return t('ui.monitorSidebar.panes.most', { count: PANES_MAX });
    return panesFit(panes.length + 1, down, size) ? undefined : t('ui.monitorSidebar.panes.noRoom');
  };

  return (
    <div
      ref={column}
      className={cc([styles.column, className])}
      onKeyDown={onKeyDown}
      data-monitor-sidebar-column=""
    >
      <div
        ref={box}
        className={cc([styles.panes, stacked && styles.stacked])}
        style={{ '--panes': panes.length } as CSSProperties}
      >
        {asMade.map(({ pane, at }) => (
          <div
            key={pane.id}
            className={cc([styles.pane, at > 0 && styles.after])}
            // Times a hundred: shares that add up to less than one wouldn't fill the window
            style={{ order: at, flexGrow: pane.share * 100 }}
            data-monitor-sidebar-pane={pane.id}
            data-in-use={pane.id === inUse || undefined}
          >
            <SidebarPane
              {...parts}
              pane={pane.id}
              dropZone={zone}
              first={at === 0}
              last={at === panes.length - 1}
              cantSplitRight={refusal(false)}
              cantSplitDown={refusal(true)}
            />
            {at < panes.length - 1 && (
              <Splitter
                orientation={stacked ? 'horizontal' : 'vertical'}
                value={Math.round(sizes[at])}
                {...limitsOf(layout, sizes, at)}
                defaultValue={Math.round((sizes[at] + sizes[at + 1]) / 2)}
                onReset={() => tabs.resize(equalLayout(layout))}
                onChange={value => tabs.resize(resizedLayout(layout, sizes, at, value))}
                label={t('ui.monitorSidebar.panes.resize')}
                title={t('ui.monitorSidebar.panes.resizeHint')}
              />
            )}
          </div>
        ))}
        {overlay}
      </div>
      {children}
    </div>
  );
}

interface SidebarPaneProps {
  pane: number;
  dropZone: TabDropZone;
  first: boolean;
  last: boolean;
  cantSplitRight?: string;
  cantSplitDown?: string;
}

/** Memoized: a drag of the splitter draws the panes' views only as their own boxes change */
const SidebarPane = memo(function SidebarPane<Mode extends string>({
  pane,
  dropZone,
  first,
  last,
  cantSplitRight,
  cantSplitDown,
  ...parts
}: MonitorSidebarParts<Mode> & SidebarPaneProps) {
  const { tabs } = parts;
  const { t } = useTranslation();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const alone = first && last;
  const use = () => tabs.use(pane);

  const closeItem = (close: () => void) => (
    <ContextMenu.Item
      label={t('ui.monitorSidebar.panes.close')}
      onAction={() => {
        close();
        tabs.closePane(pane);
      }}
    />
  );
  const { header, body, menu } = useSidebarParts(parts, {
    pane,
    dropZone,
    paneItems(id, close) {
      const then = (act: () => void) => () => {
        close();
        act();
      };
      return (
        <ContextMenu.Group>
          <ContextMenu.Item
            label={t('ui.monitorSidebar.panes.splitRight')}
            disabled={cantSplitRight !== undefined}
            detail={cantSplitRight}
            onAction={then(() => tabs.split(id, false))}
          />
          <ContextMenu.Item
            label={t('ui.monitorSidebar.panes.splitDown')}
            disabled={cantSplitDown !== undefined}
            detail={cantSplitDown}
            onAction={then(() => tabs.split(id, true))}
          />
          {!last && (
            <ContextMenu.Item
              label={t('ui.monitorSidebar.panes.moveNext')}
              onAction={then(() => tabs.move(id, 1))}
            />
          )}
          {!first && (
            <ContextMenu.Item
              label={t('ui.monitorSidebar.panes.movePrevious')}
              onAction={then(() => tabs.move(id, -1))}
            />
          )}
          {!alone && closeItem(close)}
          <ContextMenu.Divider />
        </ContextMenu.Group>
      );
    },
    emptyTrail: !alone && (
      <IconButton
        size="sm"
        variant="plain"
        color="neutral"
        aria-label={t('ui.monitorSidebar.panes.close')}
        className={styles.lock}
        data-monitor-sidebar-close-pane
        onClick={() => tabs.closePane(pane)}
      >
        <LuX />
      </IconButton>
    ),
  });
  return (
    // What a view draws outside the pane, a menu or a popover, is the pane's too: React's events
    // come from there as from inside it
    <div className={styles.paneContent} onPointerDownCapture={use} onFocusCapture={use}>
      <div
        className={styles.columnHeader}
        onContextMenu={e => {
          // A tab has its own
          if (alone || e.defaultPrevented) return;
          e.preventDefault();
          // The press took the focus out of the pane: the menu gives it back to what has it here
          focusIn(e.currentTarget.parentElement);
          setMenuAt({ x: e.clientX, y: e.clientY });
        }}
      >
        {header}
      </div>
      {body}
      {menu}
      {menuAt && (
        <ContextMenu open anchorEl={virtualAnchor(menuAt)} onClose={() => setMenuAt(null)}>
          {closeItem(() => setMenuAt(null))}
        </ContextMenu>
      )}
    </div>
  );
}) as <Mode extends string>(props: MonitorSidebarParts<Mode> & SidebarPaneProps) => ReactNode;

/** What the splitter after a pane can give it: the pane and the next one keep their least size */
function limitsOf({ stacked }: PaneLayout, sizes: readonly number[], at: number) {
  const both = sizes[at] + sizes[at + 1];
  const least = Math.min(PANE_LEAST[stacked ? 'height' : 'width'], both / 2);
  const [min, value, max] = [least, sizes[at], both - least].map(Math.round);
  return { min: Math.min(min, value), max: Math.max(max, value) };
}

/** The size of the panes' box, in its own window */
function useSize(ref: RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = el;
      setSize(was => (was.width === width && was.height === height ? was : { width, height }));
    };
    measure();
    const win = ownerWindowOf(el);
    if (typeof win.ResizeObserver === 'undefined') return;
    const observer = new win.ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/** The focus that went with a tab or a pane goes to the pane in use, or no key would reach the window */
function useFocusOfGone(box: RefObject<HTMLElement | null>, layout: PaneLayout, inUse: number) {
  const last = useRef<EventTarget | null>(null);
  const count = useRef(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const note = (e: FocusEvent) => void (last.current = e.target);
    el.addEventListener('focusin', note);
    return () => el.removeEventListener('focusin', note);
  }, [box]);
  useEffect(() => {
    const el = box.current;
    const many = Math.max(count.current, layout.panes.length) > 1;
    count.current = layout.panes.length;
    if (!el || !many || !last.current || el.contains(last.current as Node)) return;
    const doc = el.ownerDocument;
    if (doc.activeElement !== doc.body) return;
    last.current = null;
    focusIn(el.querySelector(`[data-monitor-sidebar-pane="${inUse}"]`));
  });
}

/** The focus put in a pane: on its active tab, or on its line without one */
function focusIn(pane: Element | null) {
  pane?.querySelector<HTMLElement>('[data-side-panel-focus]')?.focus();
}
