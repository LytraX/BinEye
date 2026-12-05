/**
 * The monitor sidebar's tabs for the app (UI.md, "The monitor sidebar"): the store
 * (sidebar-store.ts) with the device's pins (pins-host.ts), kept in step with what's shown.
 * - The sheet shown: the document's id and which load of it (a document opened again, or a copy
 *   with the same id, starts a new session and reads its pins), the sheet tab and the chain level
 *   on it.
 * - The monitors there: the sheet's monitor nodes, Save to file excepted.
 * - A user's selection of exactly one such monitor chooses it; any other selection (none,
 *   several, another node, Save to file) leaves the tabs alone. While the panel is closed the tabs
 *   follow all the same, and the panel stays closed.
 * - Nothing changes while a document opens; the tabs follow its sheet once it's open.
 * - The document's identity is looked at again on each change of the toolbar's document state,
 *   once the document isn't busy: a save's (a first save, a Save As) takes the session's pins
 *   there; an open's or a start's comes with the document's load, which reads them instead.
 */
import { useStore } from 'zustand';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { documents } from '@/bitsmixer/features/document/document';
import { onNodeSelect, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { hostPins } from './pins-host';
import { SidebarTabs, type SidebarState } from './sidebar-store';

/** A node the sidebar shows: a monitor with a value to read (Save to file has none) */
export function isSidebarMonitor(node: BmUiNode | undefined): boolean {
  return !!node && node.kind.startsWith('monitor.') && node.kind !== 'monitor.save';
}

export const sidebarTabs = new SidebarTabs(hostPins);
// VS Code's Save As carries them to the saved file's editor
documents.sessionPins = () => sidebarTabs.sessionPins();

export function useSidebar<T>(pick: (s: SidebarState) => T): T {
  return useStore(sidebarTabs.store, pick);
}

function liveNow(): (id: string) => boolean {
  const ids = new Set(
    useSheetStore
      .getState()
      .nodes.filter(isSidebarMonitor)
      .map(n => n.id)
  );
  return id => ids.has(id);
}

function levelNow(): string {
  return useOpenChain
    .getState()
    .levels.map(l => `${l.instance ?? ''}@${l.chain.id}`)
    .join('/');
}

/**
 * The tabs brought in step with the sheet shown. Not while a document opens: the sheets there are
 * not yet the document's, and its pins would be read against another sheet's monitors
 */
function sync(): void {
  if (useDocStore.getState().busy === 'opening') return;
  sidebarTabs.show(
    {
      doc: `${documents.docId}#${useSheetsStore.getState().documentLoad}`,
      sheet: useSheetsStore.getState().activeId,
      level: levelNow(),
    },
    liveNow()
  );
}

/** Opens the panel with a monitor's tab: *Show in sidebar*, Reveal's counterpart */
export function showInSidebar(id: string): void {
  sync();
  sidebarTabs.choose(id);
  if (!useBmSettings.getState().sidebar.open)
    useBmSettings.getState().setSidebarSetting('open', true);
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
  if (loaded) sidebarTabs.identityLoaded();
  else sidebarTabs.identityChanged();
}

let started = 0;
let stop: (() => void) | null = null;

/** Keeps the tabs in step while the sidebar is mounted; the returned function stops it */
export function startSidebarSync(): () => void {
  if (started++ === 0) {
    sync();
    const offs = [
      useSheetStore.subscribe((s, prev) => {
        if (s.nodes !== prev.nodes || s.loads !== prev.loads) sync();
      }),
      useSheetsStore.subscribe((s, prev) => {
        if (s.activeId !== prev.activeId || s.documentLoad !== prev.documentLoad) sync();
      }),
      useOpenChain.subscribe((s, prev) => {
        if (s.levels !== prev.levels) sync();
      }),
      useDocStore.subscribe((s, prev) => {
        const opened = prev.busy === 'opening' && s.busy !== 'opening';
        if (s.docId !== prev.docId || opened) sync();
        if (s.path !== prev.path || s.hasFile !== prev.hasFile || s.docId !== prev.docId)
          identitySeen();
        else if (s.busy !== prev.busy) settleIdentity();
      }),
      onNodeSelect(selected => {
        if (selected.length !== 1) return;
        const node = useSheetStore.getState().nodes.find(n => n.id === selected[0]);
        if (!isSidebarMonitor(node)) return;
        sync();
        sidebarTabs.choose(selected[0]);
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
