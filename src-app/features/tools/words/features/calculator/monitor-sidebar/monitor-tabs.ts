/**
 * The tabs of the calculator's monitor sidebar (node-canvas/monitor-sidebar/sidebar-store.ts), the
 * panel's and those of its own window, kept in step with the calculator shown last in the page and
 * with what the user selects on it. A document opened starts its sheets' tabs afresh, from the pins
 * on this device.
 */
import { settingsLayout } from '@features/node-canvas/monitor-sidebar/monitor-sidebar-settings';
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import { followingTabs } from '@features/node-canvas/monitor-sidebar/sidebar-window-state';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { kindOf } from '@shared/tools/words/node-types/models';
import type { MonitorKind } from '@shared/tools/words/node-types/monitor-number/model';
import { onNodeSelect, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { panelPins, windowPins } from '@/words/stores/monitor-pins';
import { wordsDocumentOpen } from '@/words/stores/sheet-actions';
import { setMonitorsSetting, useWordsSettingsStore } from '@/words/stores/words-settings';
import { MONITOR_ICONS } from '../nodes/monitor/monitor-icon';
import { useSidebarWindow } from './sidebar-window-state';

/** The panel's tabs */
export const monitorTabs = new SidebarTabs(panelPins);
const windowLayout = settingsLayout(
  () => useWordsSettingsStore.getState().sheets.calculator.sidebar,
  setMonitorsSetting
);
const sheets = () => Object.keys(useDocumentStore.getState().sheets);
/** The tabs of the sidebar's own window, in its panes */
export const newWindowTabs = () => new SidebarTabs({ ...windowPins, sheets }, [], windowLayout);
export const windowTabs = newWindowTabs();

/** A node's kind when it's a monitor this version draws */
export function monitorKindOf(node: CalculatorNode): MonitorKind | null {
  const kind = kindOf(node);
  return kind !== null && kind in MONITOR_ICONS ? (kind as MonitorKind) : null;
}

function sync(): void {
  // '' when no calculator is shown: the tabs are then those of a sheet without monitors
  const { sheetId } = useCalculatorStore.getState();
  const sheet = selectCalculatorSheet(useDocumentStore.getState(), sheetId);
  const nodes = (sheet?.nodes ?? []) as CalculatorNode[];
  const monitors = new Set(nodes.filter(node => monitorKindOf(node)).map(node => node.id));
  const shown = { doc: String(wordsDocumentOpen()), sheet: sheetId, level: '' };
  for (const tabs of [monitorTabs, windowTabs]) tabs.show(shown, id => monitors.has(id));
}

function follow(): () => void {
  sync();
  const stops = [
    useCalculatorStore.subscribe((state, previous) => {
      if (state.sheetId !== previous.sheetId) sync();
    }),
    useDocumentStore.subscribe((state, previous) => {
      const { sheetId } = useCalculatorStore.getState();
      const nodes = selectCalculatorSheet(state, sheetId)?.nodes;
      if (nodes !== selectCalculatorSheet(previous, sheetId)?.nodes) sync();
    }),
    onNodeSelect(selected => {
      if (selected.length !== 1) return;
      const places = { panel: monitorTabs, window: windowTabs };
      for (const tabs of followingTabs(useSidebarWindow, places)) tabs.follow(selected[0]);
    }),
  ];
  return () => stops.forEach(stop => stop());
}

let started = 0;
let stopFollowing: (() => void) | null = null;

/** Keeps the tabs in step while the panel or the window is there; the returned function stops it */
export function startMonitorTabs(): () => void {
  if (started++ === 0) stopFollowing = follow();
  return () => {
    if (--started > 0) return;
    stopFollowing?.();
    stopFollowing = null;
  };
}
