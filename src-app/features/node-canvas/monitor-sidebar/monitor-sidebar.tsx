/**
 * The monitor sidebar (node-canvas/README.md, "The monitor sidebar"): after a sheet, its monitors at
 * reading size, in tabs, for every tool on the node canvas. The rail and the panel are
 * `ui/side-panel`, the strip `ui/tab-strip`; the monitors, their tabs' words and the view drawn in a
 * tab are the tool's (`MonitorSidebarParts`).
 * - **The strip:** each tab the monitor's icon and title, its status after them; the temporary one in
 *   italics. Tabs of one title have a quiet description: the source node's title, and its output's
 *   name when that is the same too. The pin is on the tab (tab-strip.tsx). Its menu (a right-click,
 *   Shift+F10): *Pin tab* or *Unpin tab*, *Close tab*, *Reveal monitor on canvas*, and the tool's own
 *   items. An editor's tab (`editorTab`) has no pin.
 * - **The lock,** at the strip's end while there's a tab: the view shown stays whatever is selected.
 * - **The body:** only the active tab's view is drawn; the tool's words when there's no tab.
 * The sidebar's own window draws these for each of its panes (sidebar-panes.tsx).
 */
import React, { type ReactNode, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuLock, LuLockOpen } from 'react-icons/lu';
import { SidePanel } from '@ui/side-panel';
import { TabStrip, type TabDropZone, type TabMenuAnchor } from '@ui/tab-strip';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { type MonitorSidebarSettings, SIDEBAR_WIDTH } from './monitor-sidebar-settings';
import { allTabs, tabsIn } from './panes';
import { tabKey, useSidebar, type ShownSheet, type SidebarTabs } from './sidebar-store';
import { tabDescriptions, type TabSource } from './tab-descriptions';
import { editedNode, tabOrder } from './tab-model';
import styles from './monitor-sidebar.module.scss';

/** The canvas's room the sidebar never takes, in CSS pixels */
const CANVAS_KEEPS = 240;

/** What a monitor's tab shows, or an editor's */
export interface MonitorTab {
  title: string;
  icon?: ReactNode;
  status?: ReactNode;
}

/** The keys of the view drawn in a tab */
export interface ViewKeys {
  /** The tab's in this place, on this sheet: what a view keeps of its own while the tab is open */
  view: string;
  /** The tab's in its store (`tabKey`), for a mode of its own */
  tab: string;
}

/** What a tool gives the sidebar */
export interface MonitorSidebarParts<Mode extends string> {
  /** The tabs of this place */
  tabs: SidebarTabs<Mode>;
  /** The place's name: the panel and a window each have their own reading positions */
  place: string;
  /** A tab's title and icon. An id here is a monitor's, or an editor's tab (`editedNode`) */
  tabOf: (id: string) => MonitorTab;
  /** Where a monitor's input comes from, for tabs of the same title */
  sourceOf: (id: string) => TabSource | null;
  /** The active tab's view, in a `MonitorViewBox`; null when the sheet has no such monitor now */
  view: (id: string, keys: ViewKeys) => ReactNode;
  /** The nodes' colours: the body's, and the title's of the tab that opens into it */
  colors: { background: string; text: string; title: string };
  /** The words shown with no tab */
  empty: string;
  /** Whether the tab is of a node, which *Reveal* shows; every one is when not given */
  canReveal?: (id: string) => boolean;
  /** *Reveal monitor on canvas* */
  onReveal: (id: string) => void;
  /** The tool's own items, the tab menu's last */
  menuItems?: (id: string, close: () => void) => ReactNode;
  /** The tabs open changed: what's kept under the other tabs' view keys can go */
  onOpenTabs?: (isOpen: (viewKey: string) => boolean) => void;
}

/** The sidebar as a panel at its sheet's end */
export function MonitorSidebarPanel<Mode extends string>({
  settings,
  onWidthChange,
  beside,
  focusAsk,
  dataName,
  ...parts
}: MonitorSidebarParts<Mode> & {
  settings: MonitorSidebarSettings;
  onWidthChange: (width: number) => void;
  /** The width of what's before the canvas (the operations sidebar), in CSS pixels */
  beside: number;
  focusAsk: number;
  dataName: string;
}) {
  const { t } = useTranslation();
  // The panel has one pane
  const pane = useSidebar(parts.tabs, s => s.inUse);
  const { header, body, menu } = useSidebarParts(parts, { pane });
  useOpenTabs(parts);
  return (
    <SidePanel
      open={settings.open}
      focusAsk={focusAsk}
      width={settings.width}
      onWidthChange={onWidthChange}
      min={SIDEBAR_WIDTH.min}
      max={SIDEBAR_WIDTH.max}
      defaultWidth={SIDEBAR_WIDTH.default}
      reserve={beside + CANVAS_KEEPS}
      label={t('ui.monitorSidebar.title')}
      resizeLabel={t('ui.monitorSidebar.resize')}
      resizeHint={t('ui.monitorSidebar.resizeHint')}
      header={header}
      dataName={dataName}
    >
      {body}
      {menu}
    </SidePanel>
  );
}

/** The keys of a place's views on the sheet shown start with this */
const sheetViews = (place: string, shown: ShownSheet | null) =>
  shown ? `${place}\n${shown.doc}\n${shown.sheet}\n${shown.level}` : '';

/** Tells the tool which tabs a place has open, in all its panes */
export function useOpenTabs<Mode extends string>({
  tabs: store,
  place,
  onOpenTabs,
}: Pick<MonitorSidebarParts<Mode>, 'tabs' | 'place' | 'onOpenTabs'>): void {
  const views = sheetViews(
    place,
    useSidebar(store, s => s.shown)
  );
  const panes = useSidebar(store, s => s.panes);
  useEffect(() => {
    const open = new Set(allTabs(panes).map(id => `${views}\n${id}`));
    onOpenTabs?.(key => !key.startsWith(`${views}\n`) || open.has(key));
  }, [panes, views, onOpenTabs]);
}

/** The strip's last control: the view shown locked, or following the selected monitor */
function LockButton({ locked, onChange }: { locked: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <IconButton
      size="sm"
      variant={locked ? 'soft' : 'plain'}
      color={locked ? 'primary' : 'neutral'}
      aria-label={t('ui.monitorSidebar.lock.name')}
      aria-pressed={locked}
      className={styles.lock}
      data-monitor-sidebar-lock
      onClick={() => onChange(!locked)}
    >
      {locked ? <LuLock /> : <LuLockOpen />}
      <HoverHint
        kind="help"
        hint={() => t(`ui.monitorSidebar.lock.${locked ? 'unlockHint' : 'lockHint'}`)}
      />
    </IconButton>
  );
}

/** What a window with panes adds to one */
export interface PaneParts {
  pane: number;
  /** The tab menu's items for the panes */
  paneItems?: (id: string, close: () => void) => ReactNode;
  /** Where else in the window the strip's tabs can be dragged */
  dropZone?: TabDropZone;
  /** The strip's last control while the pane has no tab */
  emptyTrail?: ReactNode;
}

/** A pane's strip, its active tab's view and the tab menu */
export function useSidebarParts<Mode extends string>(
  {
    tabs: store,
    place,
    tabOf,
    sourceOf,
    view,
    colors,
    empty,
    canReveal,
    onReveal,
    menuItems,
  }: MonitorSidebarParts<Mode>,
  { pane, paneItems, dropZone, emptyTrail }: PaneParts
): { header: ReactNode; body: ReactNode; menu: ReactNode } {
  const { t } = useTranslation();
  const bodyId = useId();
  const tabs = useSidebar(store, s => tabsIn(s.panes, pane));
  const shown = useSidebar(store, s => s.shown);
  const order = tabOrder(tabs);
  const [menu, setMenu] = useState<{ id: string; at: TabMenuAnchor } | null>(null);
  const closeMenu = () => setMenu(null);
  const views = sheetViews(place, shown);
  const viewKey = (id: string) => `${views}\n${id}`;

  const shownTabs = order.map(id => ({ id, ...tabOf(id) }));
  // Two panes side by side can show monitors of one title too
  const everyTab = allTabs(useSidebar(store, s => s.panes));
  const descriptions = tabDescriptions(
    everyTab.map(id => ({ id, title: tabOf(id).title })),
    sourceOf
  );
  const { active } = tabs;
  const activeView =
    active !== null && shown
      ? view(active, { view: viewKey(active), tab: tabKey(shown, active) })
      : null;

  const header = (
    <TabStrip
      tabs={shownTabs.map(tab => ({
        ...tab,
        description: descriptions.get(tab.id),
        temporary: tab.id === tabs.temporary,
        pinned: tabs.pinned.includes(tab.id) && editedNode(tab.id) === null,
        unpinnable: editedNode(tab.id) !== null,
        data: tab.id === active ? { 'data-side-panel-focus': '' } : undefined,
      }))}
      activeId={active}
      onActivate={id => store.activate(id)}
      onClose={id => store.close(id)}
      onPin={id => store.pin(id)}
      onUnpin={id => store.unpin(id)}
      onMove={(id, index) => store.place(id, pane, index)}
      dropZone={dropZone}
      scope={views}
      onMenu={(id, at) => setMenu({ id, at })}
      label={t('ui.monitorSidebar.tabs')}
      temporaryLabel={t('ui.monitorSidebar.temporary')}
      closeLabel={t('ui.monitorSidebar.closeTab')}
      pinLabel={`${t('ui.monitorSidebar.pin')}: ${t('ui.monitorSidebar.pinHint')}`}
      unpinLabel={`${t('ui.monitorSidebar.unpin')}: ${t('ui.monitorSidebar.unpinHint')}`}
      controls={bodyId}
      surfaceColor={colors.background}
      surfaceTextColor={colors.title}
      trail={
        order.length > 0 ? (
          <LockButton locked={tabs.locked} onChange={on => store.setLocked(on, pane)} />
        ) : (
          emptyTrail
        )
      }
    />
  );

  const body = (
    <div
      id={bodyId}
      role="tabpanel"
      className={styles.body}
      style={
        {
          '--node-background-color': colors.background,
          '--node-text-color': colors.text,
        } as React.CSSProperties
      }
      data-monitor-sidebar-body={(activeView && active) ?? ''}
    >
      {activeView ? (
        <React.Fragment key={viewKey(active ?? '')}>{activeView}</React.Fragment>
      ) : (
        <div
          className={styles.empty}
          tabIndex={-1}
          data-side-panel-focus
          data-monitor-sidebar-empty
        >
          {empty}
        </div>
      )}
    </div>
  );

  const edits = menu !== null && editedNode(menu.id) !== null;
  const pinned = menu !== null && tabs.pinned.includes(menu.id);
  const pinWords = pinned ? 'unpin' : 'pin';
  const menuElement = menu && (
    <ContextMenu
      open
      anchorEl={'x' in menu.at ? virtualAnchor(menu.at) : menu.at}
      onClose={closeMenu}
    >
      {!edits && (
        <ContextMenu.Item
          label={t(`ui.monitorSidebar.${pinWords}`)}
          hint={t(`ui.monitorSidebar.${pinWords}Hint`)}
          onAction={() => {
            store[pinWords](menu.id);
            closeMenu();
          }}
        />
      )}
      <ContextMenu.Item
        label={t('ui.monitorSidebar.closeTab')}
        onAction={() => {
          store.close(menu.id);
          closeMenu();
        }}
      />
      <ContextMenu.Divider />
      {paneItems?.(menu.id, closeMenu)}
      {(canReveal?.(menu.id) ?? true) && (
        <ContextMenu.Item
          label={t(`ui.monitorSidebar.${edits ? 'revealNode' : 'reveal'}`)}
          onAction={() => {
            closeMenu();
            onReveal(menu.id);
          }}
        />
      )}
      {menuItems?.(menu.id, closeMenu)}
    </ContextMenu>
  );
  return { header, body, menu: menuElement };
}
