/**
 * The monitor sidebar (UI.md, "The monitor sidebar"): after the sheet, the monitors at reading
 * size, in tabs, each in its own view with its bar and tools (one monitor in two places,
 * monitor-view.tsx). The rail and the panel are `ui/side-panel`, the strip `ui/tab-strip`; what's
 * in the tabs is BitsMixer's (sidebar.ts).
 * - **The strip:** each tab the monitor header's icon and title, the header's status icon (live,
 *   with its popover) after them; the temporary one in italics. Tabs of one title have a quiet
 *   description: the source node's title, and its output's name when that is the same too. The
 *   pin is on the tab (tab-strip.tsx). Its menu (a right-click, Shift+F10): *Pin tab* or *Unpin
 *   tab*, *Close tab*, *Reveal monitor on canvas*, and from the panel the monitor in the sidebar's
 *   own window (sidebar-window.ts).
 * - **The lock,** at the strip's end while there's a tab: the view shown stays whatever is selected.
 * - **The body:** only the active tab's view is drawn (it reads the value; the others keep their
 *   reading position); "Select a monitor to show it here." when there's no tab, or where a
 *   selection goes when that's the sidebar's window; "Connect an input." for a monitor nothing is
 *   wired into.
 * - **Reveal:** the canvas pans only as far as the monitor needs to be in sight, at its zoom, then
 *   the monitor is selected and its node focused. Switching tabs never moves the canvas. From the
 *   window with the page on the settings or another tool, the page goes to the sheet first.
 */
import React, {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuLock, LuLockOpen } from 'react-icons/lu';
import { themeColor } from '@shared/theme/theme';
import { SidePanel } from '@ui/side-panel';
import { TabStrip, type TabMenuAnchor } from '@ui/tab-strip';
import { ContextMenu } from '@ui/menu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { BmUiNode, ReportMode, ReportNode } from '@shared/tools/bitsmixer/projection/sheet';
import { SIDEBAR_WIDTH, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { MonitorIcon, type MonitorKind } from '@/bitsmixer/features/nodes/monitor-icon';
import { nodeTitle, outputLabel } from '@/bitsmixer/features/nodes/node-look';
import { NodeStatus } from '@/bitsmixer/features/nodes/status/node-status';
import {
  keepReadingAnchors,
  type MonitorViewProps,
  type MonitorViewSize,
} from '@/bitsmixer/features/nodes/monitor-view';
import { HexMonitorView } from '@/bitsmixer/features/nodes/hex-monitor-node';
import { TextMonitorView } from '@/bitsmixer/features/nodes/text-monitor-node';
import { TreeMonitorView } from '@/bitsmixer/features/nodes/tree-monitor-node/tree-monitor-view';
import { ImageMonitorView } from '@/bitsmixer/features/image/image-monitor-node';
import { EntropyMonitorView } from '@/bitsmixer/features/entropy/entropy-monitor-node';
import { CheckMonitorView } from '@/bitsmixer/features/check/check-monitor-node';
import { DiffMonitorView } from '@/bitsmixer/features/diff/diff-monitor-node';
import { ReportMonitorView } from '@/bitsmixer/features/report/report-monitor-node';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { startSidebarSync, sidebarTabs, useSidebar, windowTabs } from './sidebar';
import { tabKey, type SidebarTabs } from './sidebar-store';
import { hasSidebarWindow, openSidebarWindow } from './sidebar-window';
import { useInWindowLabel, useSidebarWindow } from './sidebar-window-state';
import { tabOrder } from './tab-model';
import { tabDescriptions } from './tab-descriptions';
import { watchBar } from './bar-fit';
import { SaveNotice } from '@/bitsmixer/features/sheets/bitsmixer-sheet/save-notice';
import { usePanelAsks } from '@/bitsmixer/features/surface/panel-toggles';
import { ownerWindowOf } from '@ui/owner-window';
import styles from './monitor-sidebar.module.scss';

const NODE_BACKGROUND = themeColor('tools.bitsmixer.nodes.background');
const NODE_TEXT = themeColor('tools.bitsmixer.nodes.text');
const MONITOR_TEXT = themeColor('tools.bitsmixer.nodes.monitorText');
/** The size changes this long before a view's reads follow it (a drag of the panel's edge) */
const SETTLE_MS = 150;
/** The canvas's room the sidebar never takes, in CSS pixels */
const CANVAS_KEEPS = 240;

/** The canvas pans only as far as the node needs to be in sight, at its zoom, with a margin */
export function revealPan(
  view: { x: number; y: number; zoom: number },
  box: { width: number; height: number },
  node: { x: number; y: number; width: number; height: number },
  margin = 24
): { x: number; y: number } {
  const z = view.zoom;
  const left = node.x * z + view.x;
  const top = node.y * z + view.y;
  const right = left + node.width * z;
  const bottom = top + node.height * z;
  const along = (lo: number, hi: number, size: number) => {
    // Wider than the view: its start in sight
    if (hi - lo > size - 2 * margin) return margin - lo;
    if (lo < margin) return margin - lo;
    if (hi > size - margin) return size - margin - hi;
    return 0;
  };
  return { x: view.x + along(left, right, box.width), y: view.y + along(top, bottom, box.height) };
}

/** Pans to a monitor's node, selects it and focuses it */
export function revealOnCanvas(engine: NodeCanvasEngine, id: string): void {
  const rect = engine.getContainerRect();
  const node = engine.getNodeRect(id);
  if (rect && node) {
    const view = engine.getViewport();
    const to = revealPan(view, rect, node);
    if (to.x !== view.x || to.y !== view.y) engine.setViewport({ ...view, ...to });
  }
  useSheetStore.getState().select(id, false);
  // The canvas's frame: the canvas is the main page's, wherever the sidebar is drawn
  requestAnimationFrame(() => {
    const el = engine
      .getContainer()
      ?.querySelector<HTMLElement>(`[data-node-canvas-node="${CSS.escape(id)}"]`);
    const header = el?.querySelector<HTMLElement>('[data-bm-node-header] button') ?? el;
    header?.focus({ preventScroll: true });
  });
}

/** The monitor to reveal once the page shows the canvas again */
let awaited: string | null = null;

/**
 * Reveals from the window, whatever the page shows: a canvas that isn't shown has no size to pan by,
 * so the page goes to the sheet first (`goToSheet`) and `revealAwaited` does the rest there
 */
export function revealFromWindow(engine: NodeCanvasEngine, id: string, goToSheet: () => void) {
  const rect = engine.getContainerRect();
  if (rect && rect.width > 0 && rect.height > 0) {
    revealOnCanvas(engine, id);
    return;
  }
  awaited = id;
  goToSheet();
}

/** The sheet is shown: the monitor asked for meanwhile is revealed */
export function revealAwaited(engine: NodeCanvasEngine): void {
  if (awaited === null) return;
  const id = awaited;
  awaited = null;
  revealOnCanvas(engine, id);
}

export function MonitorSidebar() {
  const engine = useNodeCanvasEngine();
  const { t } = useTranslation();
  const { open, width } = useBmSettings(s => s.sidebar);
  // A closed ops panel takes no width
  const picker = useBmSettings(s => (s.picker.open ? s.picker.width : 0));
  const setSidebar = useBmSettings(s => s.setSidebarSetting);
  const focusAsk = usePanelAsks(s => s.sidebarFocus);
  useEffect(() => startSidebarSync(), []);
  const { header, body, menu } = useSidebarParts(sidebarTabs, 'panel', id =>
    revealOnCanvas(engine, id)
  );

  return (
    <SidePanel
      open={open}
      focusAsk={focusAsk}
      width={width}
      onWidthChange={w => setSidebar('width', w)}
      min={SIDEBAR_WIDTH.min}
      max={SIDEBAR_WIDTH.max}
      defaultWidth={SIDEBAR_WIDTH.default}
      reserve={picker + CANVAS_KEEPS}
      label={t('tools.bitsmixer.sidebar.title')}
      resizeLabel={t('tools.bitsmixer.sidebar.resize')}
      resizeHint={t('tools.bitsmixer.sidebar.resizeHint')}
      header={header}
      dataName="bm-monitors"
    >
      {body}
      {menu}
    </SidePanel>
  );
}

/**
 * The sidebar's strip and its active tab's view in a column that fills its box: the sidebar as its
 * own window draws it, over the window's tabs, with the notice of the saves asked there
 */
export function MonitorSidebarColumn() {
  const engine = useNodeCanvasEngine();
  const navigate = useNavigate();
  const { header, body, menu } = useSidebarParts(windowTabs, 'window', id =>
    revealFromWindow(engine, id, () => void navigate(TOOL_ROUTES.bitsmixer))
  );
  return (
    <div className={styles.column} data-bm-sidebar-column="">
      <div className={styles.columnHeader}>{header}</div>
      {body}
      {menu}
      <SaveNotice />
    </div>
  );
}

/** The strip's last control: the view shown locked, or following the selected monitor */
function LockButton({ locked, onChange }: { locked: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      size="sm"
      variant={locked ? 'soft' : 'plain'}
      color={locked ? 'primary' : 'neutral'}
      aria-label={t('tools.bitsmixer.sidebar.lock.name')}
      aria-pressed={locked}
      className={styles.lock}
      data-bm-sidebar-lock
      onClick={() => onChange(!locked)}
    >
      {locked ? <LuLock /> : <LuLockOpen />}
      <HoverHint
        hint={() => t(`tools.bitsmixer.sidebar.lock.${locked ? 'unlockHint' : 'lockHint'}`)}
      />
    </IconButton>
  );
}

/**
 * The sidebar's strip, its active tab's view and the tab menu, over the tabs of the panel or of
 * the window
 */
function useSidebarParts(
  store: SidebarTabs,
  place: 'panel' | 'window',
  reveal: (id: string) => void
): { header: ReactNode; body: ReactNode; menu: ReactNode } {
  const { t } = useTranslation();
  const bodyId = useId();
  const tabs = useSidebar(store, s => s.tabs);
  const shown = useSidebar(store, s => s.shown);
  const windowLabel = useInWindowLabel();
  const windowOpen = useSidebarWindow(s => s.win !== null);
  const windowLocked = useSidebar(windowTabs, s => s.tabs.locked);
  // The panel's words for a selection that goes to the window (`followingTabs`)
  const followedInWindow = place === 'panel' && windowOpen && !windowLocked;
  const order = tabOrder(tabs);
  const nodes = useSheetStore(s => s.nodes);
  const edges = useSheetStore(s => s.edges);
  const byId = new Map(nodes.map(n => [n.id, n]));
  const [menu, setMenu] = useState<{
    id: string;
    at: TabMenuAnchor;
  } | null>(null);
  // Each place has its own reading positions for the same monitor
  const shownKey = shown ? `${place}\n${shown.doc}\n${shown.sheet}\n${shown.level}` : '';
  const viewKey = (id: string) => `${shownKey}\n${id}`;

  // The reading positions of the tabs no longer open go
  const openKeys = order.map(viewKey).join('\t');
  useEffect(() => {
    const keep = new Set(openKeys.split('\t'));
    keepReadingAnchors(key => !key.startsWith(`${shownKey}\n`) || keep.has(key));
  }, [openKeys, shownKey]);

  const titled = order.map(id => ({ id, title: nodeTitle(byId.get(id)) }));
  const descriptions = tabDescriptions(titled, id => {
    const wire = edges.find(e => e.to.node === id);
    const source = wire ? byId.get(wire.from.node) : undefined;
    return wire && source
      ? { node: nodeTitle(source), output: outputLabel(source, wire.from.port) }
      : null;
  });
  const items = titled.map(({ id, title }) => {
    const node = byId.get(id);
    return {
      id,
      title,
      description: descriptions.get(id),
      icon: node ? <MonitorIcon kind={node.kind as MonitorKind} /> : undefined,
      status: node ? <NodeStatus nodeId={id} title={title} /> : undefined,
      temporary: id === tabs.temporary,
      pinned: tabs.pinned.includes(id),
      data: id === tabs.active ? { 'data-side-panel-focus': '' } : undefined,
    };
  });
  const active = tabs.active !== null ? byId.get(tabs.active) : undefined;

  const header = (
    <TabStrip
      tabs={items}
      activeId={tabs.active}
      onActivate={id => store.activate(id)}
      onClose={id => store.close(id)}
      onPin={id => store.pin(id)}
      onUnpin={id => store.unpin(id)}
      onMenu={(id, at) => setMenu({ id, at })}
      label={t('tools.bitsmixer.sidebar.tabs')}
      temporaryLabel={t('tools.bitsmixer.sidebar.temporary')}
      closeLabel={t('tools.bitsmixer.sidebar.closeTab')}
      pinLabel={`${t('tools.bitsmixer.sidebar.pin')}: ${t('tools.bitsmixer.sidebar.pinHint')}`}
      unpinLabel={`${t('tools.bitsmixer.sidebar.unpin')}: ${t('tools.bitsmixer.sidebar.unpinHint')}`}
      controls={bodyId}
      surfaceColor={NODE_BACKGROUND}
      surfaceTextColor={MONITOR_TEXT}
      trail={
        order.length > 0 && <LockButton locked={tabs.locked} onChange={on => store.setLocked(on)} />
      }
    />
  );

  const menuPinned = menu ? tabs.pinned.includes(menu.id) : false;
  const body = (
    <div
      id={bodyId}
      role="tabpanel"
      className={styles.body}
      style={
        {
          '--node-background-color': NODE_BACKGROUND,
          '--node-text-color': NODE_TEXT,
        } as React.CSSProperties
      }
      data-bm-sidebar-body={active?.id ?? ''}
    >
      {active ? (
        <SidebarMonitor
          key={`${shownKey}\n${active.id}`}
          node={active}
          tabs={store}
          modeKey={shown ? tabKey(shown, active.id) : ''}
          viewKey={viewKey(active.id)}
        />
      ) : (
        <div className={styles.empty} tabIndex={-1} data-side-panel-focus data-bm-sidebar-empty>
          {t(`tools.bitsmixer.sidebar.${followedInWindow ? 'emptyInWindow' : 'empty'}`)}
        </div>
      )}
    </div>
  );
  const menuElement = menu && (
    <ContextMenu
      open
      anchorEl={'x' in menu.at ? virtualAnchor(menu.at) : menu.at}
      onClose={() => setMenu(null)}
    >
      {menuPinned ? (
        <ContextMenu.Item
          label={t('tools.bitsmixer.sidebar.unpin')}
          hint={t('tools.bitsmixer.sidebar.unpinHint')}
          onAction={() => {
            store.unpin(menu.id);
            setMenu(null);
          }}
        />
      ) : (
        <ContextMenu.Item
          label={t('tools.bitsmixer.sidebar.pin')}
          hint={t('tools.bitsmixer.sidebar.pinHint')}
          onAction={() => {
            store.pin(menu.id);
            setMenu(null);
          }}
        />
      )}
      <ContextMenu.Item
        label={t('tools.bitsmixer.sidebar.closeTab')}
        onAction={() => {
          store.close(menu.id);
          setMenu(null);
        }}
      />
      <ContextMenu.Divider />
      <ContextMenu.Item
        label={t('tools.bitsmixer.sidebar.reveal')}
        onAction={() => {
          const id = menu.id;
          setMenu(null);
          reveal(id);
        }}
      />
      {place === 'panel' && hasSidebarWindow && (
        <ContextMenu.Item
          label={windowLabel}
          onAction={() => {
            // In the click itself: a browser opens a window only there
            openSidebarWindow(menu.id);
            setMenu(null);
          }}
        />
      )}
    </ContextMenu>
  );
  return { header, body, menu: menuElement };
}

/** The measured box of an element, and whether it's still changing */
function useBox(ref: React.RefObject<HTMLElement | null>): MonitorViewSize | null {
  const [box, setBox] = useState<MonitorViewSize | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measure = useCallback((settled: boolean) => {
    const el = ref.current;
    if (!el) return;
    const width = Math.floor(el.clientWidth);
    const height = Math.floor(el.clientHeight);
    setBox(b =>
      b && b.width === width && b.height === height && b.resizing === !settled
        ? b
        : { width, height, resizing: !settled }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    measure(true);
    const el = ref.current;
    // The box's own window: drawn in another window, it lays out there
    const win = el ? ownerWindowOf(el) : window;
    if (!el || typeof win.ResizeObserver === 'undefined') return;
    let first = true;
    const observer = new win.ResizeObserver(() => {
      // The observer's first call is the size just measured
      if (first) {
        first = false;
        return;
      }
      measure(false);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => measure(true), SETTLE_MS);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [ref, measure]);
  return box;
}

/** Where a tab's own mode is kept: its place's tabs, and its key there */
interface TabModes {
  tabs: SidebarTabs;
  modeKey: string;
}

/** A Report in a tab: its mode is the tab's own, everything else the node's */
function SidebarReport({
  node,
  viewKey,
  tabs,
  modeKey,
  ...props
}: MonitorViewProps<ReportNode> & { viewKey: string } & TabModes) {
  const mode = useSidebar(tabs, s => s.modes[modeKey]) ?? node.mode;
  useEffect(() => tabs.startMode(modeKey, node.mode), [tabs, modeKey, node.mode]);
  const settings = useMemo(
    () => ({
      value: { mode },
      set: (change: { mode?: ReportMode }) => {
        if (change.mode) tabs.setMode(modeKey, change.mode);
      },
    }),
    [mode, tabs, modeKey]
  );
  return <ReportMonitorView node={node} {...props} viewKey={viewKey} settings={settings} />;
}

function SidebarMonitor({
  node,
  viewKey,
  tabs,
  modeKey,
}: { node: BmUiNode; viewKey: string } & TabModes) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useBox(boxRef);
  const wired = useSheetStore(
    s => node.kind === 'monitor.report' || s.edges.some(e => e.to.node === node.id)
  );
  const drawn = !!box && box.width > 0 && box.height > 0;
  // The bar keeps its actions at any width of the panel: its information gives way (bar-fit.ts)
  useLayoutEffect(() => {
    const bar = boxRef.current?.querySelector('[data-bm-monitor-tools]')?.parentElement;
    return bar ? watchBar(bar) : undefined;
  }, [drawn, wired]);
  let view: React.ReactNode = null;
  if (box && box.width > 0 && box.height > 0) {
    // The node's width counts its border: the view's own is the box's
    const size = { ...box, width: box.width + 2 };
    const props = { place: 'sidebar' as const, size, viewKey };
    switch (node.kind) {
      case 'monitor.hex':
        view = <HexMonitorView node={node} {...props} />;
        break;
      case 'monitor.text':
        view = <TextMonitorView node={node} {...props} />;
        break;
      case 'monitor.tree':
        view = <TreeMonitorView node={node} {...props} />;
        break;
      case 'monitor.image':
        view = <ImageMonitorView node={node} {...props} />;
        break;
      case 'monitor.entropy':
        view = <EntropyMonitorView node={node} {...props} />;
        break;
      case 'monitor.check':
        view = <CheckMonitorView node={node} {...props} />;
        break;
      case 'monitor.diff':
        view = <DiffMonitorView node={node} {...props} />;
        break;
      case 'monitor.report':
        view = <SidebarReport node={node} tabs={tabs} modeKey={modeKey} {...props} />;
        break;
    }
  }
  return (
    <div
      ref={boxRef}
      className={styles.monitor}
      data-bm-sidebar-monitor={node.id}
      data-bm-sidebar-kind={node.kind}
    >
      {wired ? (
        view
      ) : (
        <div className={styles.empty} data-bm-sidebar-no-input>
          {t('tools.bitsmixer.sidebar.noInput')}
        </div>
      )}
    </div>
  );
}
