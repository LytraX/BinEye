/**
 * The monitor sidebar's tabs for the app (UI.md, "The monitor sidebar"): the store
 * (sidebar-store.ts) with the device's pins (pins-host.ts), kept in step with what's shown.
 * - The sheet shown: the document's id, the sheet tab and the chain level on it.
 * - The monitors there: the sheet's monitor nodes, Save to file excepted.
 * - A user's selection of exactly one such monitor chooses it; any other selection (none,
 *   several, another node, Save to file) leaves the tabs alone. While the panel is closed the tabs
 *   follow all the same, and the panel stays closed.
 * - The document's identity (a first save, a Save As) is looked at again on each change of the
 *   toolbar's document state.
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

function sync(): void {
  sidebarTabs.show(
    { doc: documents.docId, sheet: useSheetsStore.getState().activeId, level: levelNow() },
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
        if (s.activeId !== prev.activeId) sync();
      }),
      useOpenChain.subscribe((s, prev) => {
        if (s.levels !== prev.levels) sync();
      }),
      useDocStore.subscribe((s, prev) => {
        if (s.docId !== prev.docId) sync();
        if (s.path !== prev.path || s.hasFile !== prev.hasFile || s.docId !== prev.docId)
          sidebarTabs.identityChanged();
      }),
      onNodeSelect(selected => {
        if (selected.length !== 1) return;
        const node = useSheetStore.getState().nodes.find(n => n.id === selected[0]);
        if (!isSidebarMonitor(node)) return;
        sync();
        sidebarTabs.choose(selected[0]);
      }),
    ];
    stop = () => offs.forEach(off => off());
  }
  return () => {
    if (--started === 0) {
      stop?.();
      stop = null;
    }
  };
}
