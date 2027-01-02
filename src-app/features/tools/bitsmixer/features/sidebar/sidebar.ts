/**
 * The monitor sidebar's tabs for the app (UI.md, "The monitor sidebar"): the store
 * (node-canvas/monitor-sidebar/sidebar-store.ts) with the device's pins (pins-host.ts), kept in step with what's shown.
 * - The sheet shown: the document's id and which load of it (a document opened again, or a copy
 *   with the same id, starts a new session and reads its pins), the sheet tab and the chain level
 *   on it.
 * - The monitors there: the sheet's monitor nodes, Save to file excepted. The nodes that a tab can
 *   edit (edit-input.ts): its Inputs and Lists, in a chain that can be edited.
 * - A user's selection of exactly one such monitor chooses it; any other selection (none,
 *   several, another node, Save to file) leaves the tabs alone. While the panel is closed the tabs
 *   follow all the same, and the panel stays closed.
 * - **The sidebar's own window** (sidebar-window.ts) has tabs of its own over the same sheet, kept
 *   in step as the panel's are, the window open or not. A selection goes to each of the two whose
 *   view isn't locked: so one follows the canvas while the other, locked, keeps its monitor.
 *   *Show in sidebar* goes there too; with both locked, to the window while it's open.
 * - While a document opens there are no tabs, from when its nodes are on the sheet: the tabs follow
 *   its sheet once it's open.
 * - The document's identity is looked at again on each change of the toolbar's document state,
 *   once the document isn't busy: a save's (a first save, a Save As) takes the session's pins
 *   there; an open's or a start's comes with the document's load, which reads them instead.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import type {
  BmUiNode,
  InputNode,
  ListInputNode,
  RequestNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { documents } from '@/bitsmixer/features/document/document';
import { onNodeSelect, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { hostPins, windowPins } from './pins-host';
import { settingsLayout } from '@features/node-canvas/monitor-sidebar/monitor-sidebar-settings';
import { paneOf, tabsIn } from '@features/node-canvas/monitor-sidebar/panes';
import type { ShownSheet } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { editorTab } from '@features/node-canvas/monitor-sidebar/tab-model';
import {
  followingTabs,
  isWindowOpen,
} from '@features/node-canvas/monitor-sidebar/sidebar-window-state';
import { useSidebarWindow } from './sidebar-window-state';
import { ReportTabs } from './report-tabs';

/** A node the sidebar shows: a monitor with a value to read (Save to file has none) */
export function isSidebarMonitor(node: BmUiNode | undefined): boolean {
  return !!node && node.kind.startsWith('monitor.') && node.kind !== 'monitor.save';
}

/** A node that a tab can edit: an Input, a List or a Request */
export function isSidebarInput(node: BmUiNode): node is InputNode | ListInputNode | RequestNode {
  return node.kind === 'input' || node.kind === 'input.list' || isRequestNode(node);
}

/**
 * The tab of all the document's variables, which no node is behind: no node's id has a `~`. It goes
 * along from sheet to sheet, as they do
 */
export const VARIABLES_TAB = editorTab('~variables');
const takesVariables = () => useOpenChain.getState().levels.length === 0;

/** The panel's tabs */
export const sidebarTabs = new ReportTabs(hostPins);
const windowLayout = settingsLayout(
  () => useBmSettings.getState().sidebar,
  (key, value) => useBmSettings.getState().setSidebarSetting(key, value)
);
const sheets = () => useSheetsStore.getState().tabs.map(tab => tab.id);
/** The tabs of the sidebar's own window, in its panes */
export const newWindowTabs = () => new ReportTabs({ ...windowPins, sheets }, windowLayout);
export const windowTabs = newWindowTabs();
const BOTH = [sidebarTabs, windowTabs];
const following = () => followingTabs(useSidebarWindow, { panel: sidebarTabs, window: windowTabs });
// VS Code's Save As carries them to the saved file's editor
documents.sessionPins = () => sidebarTabs.sessionPins();

function liveNow(): (id: string) => boolean {
  const { nodes } = useSheetStore.getState();
  const inputs = shownReadOnly() ? [] : nodes.filter(isSidebarInput);
  const ids = new Set([
    ...nodes.filter(isSidebarMonitor).map(n => n.id),
    ...inputs.map(n => editorTab(n.id)),
    ...(takesVariables() ? [VARIABLES_TAB] : []),
  ]);
  return id => ids.has(id);
}

function levelNow(): string {
  return useOpenChain
    .getState()
    .levels.map(l => `${l.instance ?? ''}@${l.chain.id}`)
    .join('/');
}

/** The document load whose tabs are shown */
let shownLoad: number | null = null;

/**
 * The tabs brought in step with the sheet shown. Not while a document opens: the sheets there are
 * not yet the document's, and its pins would be read against another sheet's monitors. Once its
 * nodes are on the sheet the tabs of the document before go, though: an id is another node there
 */
export function syncSidebar(): void {
  const { documentLoad } = useSheetsStore.getState();
  if (useDocStore.getState().busy === 'opening') {
    if (documentLoad !== shownLoad) for (const tabs of BOTH) tabs.leave();
    return;
  }
  shownLoad = documentLoad;
  const shown = {
    doc: `${documents.docId}#${documentLoad}`,
    sheet: useSheetsStore.getState().activeId,
    level: levelNow(),
  };
  const live = liveNow();
  for (const tabs of BOTH) showKeeping(tabs, shown, live);
}

/** Another sheet of the document shown, the variables still in view when they were */
function showKeeping(tabs: ReportTabs, next: ShownSheet, live: (id: string) => boolean): void {
  const { shown, panes } = tabs.state;
  const pane = shown?.doc === next.doc ? paneOf(panes, VARIABLES_TAB) : undefined;
  const isInView = pane !== undefined && tabsIn(panes, pane).active === VARIABLES_TAB;
  tabs.show(next, live);
  if (isInView) tabs.choose(VARIABLES_TAB);
}

export function openSidebar(): void {
  const settings = useBmSettings.getState();
  if (!settings.sidebar.open) settings.setSidebarSetting('open', true);
}

/**
 * A monitor's tab shown: *Show in sidebar*, Reveal's counterpart. Where a selection would go, or
 * with every view locked in the sidebar's window while it's open; the panel opens for it
 * when the window doesn't show it
 */
export function showInSidebar(id: string): void {
  syncSidebar();
  const [asked = isWindowOpen(useSidebarWindow) ? windowTabs : sidebarTabs, ...others] =
    following();
  asked.choose(id);
  for (const tabs of others) tabs.follow(id);
  if (asked === sidebarTabs) openSidebar();
}

/** The document load seen when the identity changed, until the document isn't busy */
let identityLoad: number | null = null;

function identitySeen(): void {
  identityLoad ??= useSheetsStore.getState().documentLoad;
  settleIdentity();
}

function settleIdentity(): void {
  if (identityLoad === null || useDocStore.getState().busy) return;
  const loaded = useSheetsStore.getState().documentLoad !== identityLoad;
  identityLoad = null;
  for (const tabs of BOTH) {
    if (loaded) tabs.identityLoaded();
    else tabs.identityChanged();
  }
}

let started = 0;
let stop: (() => void) | null = null;

/** Keeps the tabs in step while the panel or the window is there; the returned function stops it */
export function startSidebarSync(): () => void {
  if (started++ === 0) {
    syncSidebar();
    const offs = [
      useSheetStore.subscribe((s, prev) => {
        if (s.nodes !== prev.nodes || s.loads !== prev.loads) syncSidebar();
      }),
      useSheetsStore.subscribe((s, prev) => {
        if (s.activeId !== prev.activeId || s.documentLoad !== prev.documentLoad) syncSidebar();
      }),
      useOpenChain.subscribe((s, prev) => {
        if (s.levels !== prev.levels) syncSidebar();
      }),
      useDocStore.subscribe((s, prev) => {
        const opened = prev.busy === 'opening' && s.busy !== 'opening';
        if (s.docId !== prev.docId || opened) syncSidebar();
        if (s.path !== prev.path || s.hasFile !== prev.hasFile || s.docId !== prev.docId)
          identitySeen();
        else if (s.busy !== prev.busy) settleIdentity();
      }),
      onNodeSelect(selected => {
        if (selected.length !== 1) return;
        const node = useSheetStore.getState().nodes.find(n => n.id === selected[0]);
        if (!isSidebarMonitor(node)) return;
        syncSidebar();
        if (useDocStore.getState().busy === 'opening') return;
        for (const tabs of following()) tabs.follow(selected[0]);
      }),
    ];
    stop = () => {
      offs.forEach(off => off());
      identityLoad = null;
    };
  }
  return () => {
    if (--started === 0) {
      stop?.();
      stop = null;
    }
  };
}
