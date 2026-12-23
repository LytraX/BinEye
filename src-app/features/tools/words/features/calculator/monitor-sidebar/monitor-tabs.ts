/**
 * The tabs of the calculator's monitor sidebar (node-canvas/monitor-sidebar/sidebar-store.ts), kept in
 * step with the sheet shown and with what the user selects on it. A document opened starts its
 * sheets' tabs afresh, from the pins on this device.
 */
import { SidebarTabs } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { kindOf } from '@shared/tools/words/node-types/models';
import type { MonitorKind } from '@shared/tools/words/node-types/monitor-number/model';
import { onNodeSelect, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { monitorPins } from '@/words/stores/monitor-pins';
import { wordsDocumentOpen } from '@/words/stores/sheet-actions';
import { MONITOR_ICONS } from '../nodes/monitor/monitor-icon';

export const monitorTabs = new SidebarTabs(monitorPins);

/** A node's kind when it's a monitor this version draws */
export function monitorKindOf(node: CalculatorNode): MonitorKind | null {
  const kind = kindOf(node);
  return kind !== null && kind in MONITOR_ICONS ? (kind as MonitorKind) : null;
}

function sync(): void {
  const { sheetId } = useCalculatorStore.getState();
  // None while a document is replaced
  const sheet = selectCalculatorSheet(useDocumentStore.getState(), sheetId);
  if (!sheet) return;
  const monitors = new Set(
    (sheet.nodes as CalculatorNode[]).filter(node => monitorKindOf(node)).map(node => node.id)
  );
  monitorTabs.show({ doc: String(wordsDocumentOpen()), sheet: sheetId, level: '' }, id =>
    monitors.has(id)
  );
}

/** Keeps the tabs in step while a calculator is on the screen; the returned function stops it */
export function startMonitorTabs(): () => void {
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
      if (selected.length === 1) monitorTabs.follow(selected[0]);
    }),
  ];
  return () => stops.forEach(stop => stop());
}
