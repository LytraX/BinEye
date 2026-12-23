/**
 * The monitor sidebar (node-canvas/README.md, "The monitor sidebar"): after a sheet, its monitors at
 * reading size, in tabs, for every tool on the node canvas. The rail and the panel are
 * `ui/side-panel`, the strip `ui/tab-strip`; the monitors, their tabs' words and the view drawn in a
 * tab are the tool's (`MonitorSidebarParts`).
 * - **The strip:** each tab the monitor's icon and title, its status after them; the temporary one in
 *   italics. Tabs of one title have a quiet description: the source node's title, and its output's
 *   name when that is the same too. The pin is on the tab (tab-strip.tsx). Its menu (a right-click,
 *   Shift+F10): *Pin tab* or *Unpin tab*, *Close tab*, *Reveal monitor on canvas*, and the tool's own
 *   items.
 * - **The lock,** at the strip's end while there's a tab: the view shown stays whatever is selected.
 * - **The body:** only the active tab's view is drawn; the tool's words when there's no tab.
 */
import React, { type ReactNode, useEffect, useId, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { IconButton } from '@mui/joy';
import { LuLock, LuLockOpen } from 'react-icons/lu';
import { SidePanel } from '@ui/side-panel';
import { TabStrip, type TabMenuAnchor } from '@ui/tab-strip';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { type MonitorSidebarSettings, SIDEBAR_WIDTH } from './monitor-sidebar-settings';
import { tabKey, useSidebar, type SidebarTabs } from './sidebar-store';
import { tabDescriptions, type TabSource } from './tab-descriptions';
import { tabOrder } from './tab-model';
import styles from './monitor-sidebar.module.scss';

/** The canvas's room the sidebar never takes, in CSS pixels */
const CANVAS_KEEPS = 240;

/** What a monitor's tab shows */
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
  /** A monitor's tab, by its id */
  tabOf: (id: string) => MonitorTab;
  /** Where a monitor's input comes from, for tabs of the same title */
  sourceOf: (id: string) => TabSource | null;
  /** The active tab's view, in a `MonitorViewBox`; null when the sheet has no such monitor now */
  view: (id: string, keys: ViewKeys) => ReactNode;
  /** The nodes' colours: the body's, and the title's of the tab that opens into it */
  colors: { background: string; text: string; title: string };
  /** The words shown with no tab */
  empty: string;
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
  const { header, body, menu } = useSidebarParts(parts);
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

/** The sidebar in a column that fills its box, as a window of its own shows it */
export function MonitorSidebarColumn<Mode extends string>({
  className,
  children,
  ...parts
}: MonitorSidebarParts<Mode> & { className?: string; children?: ReactNode }) {
  const { header, body, menu } = useSidebarParts(parts);
  return (
    <div className={cc([styles.column, className])} data-monitor-sidebar-column="">
      <div className={styles.columnHeader}>{header}</div>
      {body}
      {menu}
      {children}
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
      aria-label={t('ui.monitorSidebar.lock.name')}
      aria-pressed={locked}
      className={styles.lock}
      data-monitor-sidebar-lock
      onClick={() => onChange(!locked)}
    >
      {locked ? <LuLock /> : <LuLockOpen />}
      <HoverHint hint={() => t(`ui.monitorSidebar.lock.${locked ? 'unlockHint' : 'lockHint'}`)} />
    </IconButton>
  );
}

/** The sidebar's strip, its active tab's view and the tab menu */
function useSidebarParts<Mode extends string>({
  tabs: store,
  place,
  tabOf,
  sourceOf,
  view,
  colors,
  empty,
  onReveal,
  menuItems,
  onOpenTabs,
}: MonitorSidebarParts<Mode>): { header: ReactNode; body: ReactNode; menu: ReactNode } {
  const { t } = useTranslation();
  const bodyId = useId();
  const tabs = useSidebar(store, s => s.tabs);
  const shown = useSidebar(store, s => s.shown);
  const order = tabOrder(tabs);
  const [menu, setMenu] = useState<{ id: string; at: TabMenuAnchor } | null>(null);
  const closeMenu = () => setMenu(null);
  const shownKey = shown ? `${place}\n${shown.doc}\n${shown.sheet}\n${shown.level}` : '';
  const viewKey = (id: string) => `${shownKey}\n${id}`;

  const openKeys = order.map(viewKey).join('\t');
  useEffect(() => {
    const open = new Set(openKeys.split('\t'));
    onOpenTabs?.(key => !key.startsWith(`${shownKey}\n`) || open.has(key));
  }, [openKeys, shownKey, onOpenTabs]);

  const shownTabs = order.map(id => ({ id, ...tabOf(id) }));
  const descriptions = tabDescriptions(shownTabs, sourceOf);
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
        pinned: tabs.pinned.includes(tab.id),
        data: tab.id === active ? { 'data-side-panel-focus': '' } : undefined,
      }))}
      activeId={active}
      onActivate={id => store.activate(id)}
      onClose={id => store.close(id)}
      onPin={id => store.pin(id)}
      onUnpin={id => store.unpin(id)}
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
        order.length > 0 && <LockButton locked={tabs.locked} onChange={on => store.setLocked(on)} />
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

  const pinned = menu !== null && tabs.pinned.includes(menu.id);
  const pinWords = pinned ? 'unpin' : 'pin';
  const menuElement = menu && (
    <ContextMenu
      open
      anchorEl={'x' in menu.at ? virtualAnchor(menu.at) : menu.at}
      onClose={closeMenu}
    >
      <ContextMenu.Item
        label={t(`ui.monitorSidebar.${pinWords}`)}
        hint={t(`ui.monitorSidebar.${pinWords}Hint`)}
        onAction={() => {
          store[pinWords](menu.id);
          closeMenu();
        }}
      />
      <ContextMenu.Item
        label={t('ui.monitorSidebar.closeTab')}
        onAction={() => {
          store.close(menu.id);
          closeMenu();
        }}
      />
      <ContextMenu.Divider />
      <ContextMenu.Item
        label={t('ui.monitorSidebar.reveal')}
        onAction={() => {
          closeMenu();
          onReveal(menu.id);
        }}
      />
      {menuItems?.(menu.id, closeMenu)}
    </ContextMenu>
  );
  return { header, body, menu: menuElement };
}
