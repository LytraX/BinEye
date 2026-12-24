/**
 * *Show in sidebar* (UI.md, "Show in sidebar"): an output's value in the monitor sidebar, from its
 * port's menu or its result strip's menu.
 * - **The view:** by the value's type: Text for text and scalars, Tree for records and lists, Hex
 *   for bytes and anything else; *Show in sidebar as…* offers the other views whose input takes
 *   the value (Image for bytes, ...). Save to file has no value to read and the Check monitor
 *   isn't a view of one value: neither is offered.
 * - **The monitor:** the first monitor of that view already wired to that exact output (its twin
 *   socket's wires count); else a new one beside the source, its input on a point past the
 *   output (to the right of a side socket, under a twin socket on the bottom edge), wired from the
 *   same socket. The add and the wire are one undoable edit; a wire the sheet refuses leaves no
 *   node behind.
 * It works before the value is ready (the view shows its waiting state), and opens the panel.
 */
import { placeLanding } from '@features/node-canvas/canvas/drop-place';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { PortRef } from '@shared/domain/edges';
import { twinPortId } from '@shared/domain/ports';
import { isList, itemOf } from '@shared/tools/bitsmixer/list-types';
import { MONITOR_IN, type BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { useSheetStore, type SheetState } from '@/bitsmixer/stores/sheet-store';
import { outputTypeOf, portOf } from '@shared/tools/bitsmixer/edit/wires';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { refuse, shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { isScalar } from '@shared/tools/bitsmixer/value-text';
import { entryPorts, takeTier } from '@/bitsmixer/features/sheets/bitsmixer-sheet/drop-add';
import { followPlace, roughAt } from '@/bitsmixer/features/sheets/bitsmixer-sheet/place-new';
import { showInSidebar } from './sidebar';

/** The views *Show in sidebar* offers, in the order *Show in sidebar as…* lists them */
export const SIDEBAR_VIEWS = [
  'monitor.text',
  'monitor.tree',
  'monitor.hex',
  'monitor.image',
  'monitor.entropy',
] as const;

export type SidebarView = (typeof SIDEBAR_VIEWS)[number];

/** How far past the output a new monitor's input goes, in world pixels */
const GAP = 80;

/** The view a value of `type` is shown in, and the others that take it */
export function sidebarViews(type: string): { view: SidebarView | null; others: SidebarView[] } {
  const takes = SIDEBAR_VIEWS.filter(kind =>
    entryPorts({ kind }, 'in').some(p => p.id === MONITOR_IN && takeTier(p, type) !== null)
  );
  const base = itemOf(type) ?? type;
  const wanted: SidebarView =
    isList(type) || base === 'record'
      ? 'monitor.tree'
      : base === 'image'
        ? 'monitor.image'
        : base === 'text' || isScalar(base)
          ? 'monitor.text'
          : 'monitor.hex';
  const view = takes.includes(wanted) ? wanted : (takes[0] ?? null);
  return { view, others: takes.filter(k => k !== view) };
}

/** The views an output offers: none for a port that isn't an output there */
export function outputViews(
  state: Pick<SheetState, 'nodes' | 'edges'>,
  from: PortRef
): { view: SidebarView | null; others: SidebarView[] } {
  const node = state.nodes.find(n => n.id === from.node);
  const port = node ? portOf(node, from.port) : undefined;
  if (!port || port.direction !== 'out') return { view: null, others: [] };
  return sidebarViews(outputTypeOf(state, from));
}

/** The first monitor of a view wired to that exact output (either of its sockets) */
export function wiredMonitor(
  state: Pick<SheetState, 'nodes' | 'edges'>,
  from: PortRef,
  kind: SidebarView
): string | null {
  for (const e of state.edges) {
    if (e.from.node !== from.node || e.from.port !== from.port || e.to.port !== MONITOR_IN)
      continue;
    const to = state.nodes.find(n => n.id === e.to.node);
    if (to?.kind === kind) return to.id;
  }
  return null;
}

/** Where the new monitor's input goes: past the output, away from its node */
function landingPoint(
  engine: NodeCanvasEngine | null,
  from: PortRef,
  twin: boolean,
  source: BmUiNode
): { x: number; y: number } {
  const port = engine?.getPortWorld(from.node, twin ? twinPortId(from.port) : from.port);
  const rect = engine?.getNodeRect(from.node);
  if (twin && rect) {
    const x = port?.x ?? rect.x + rect.width / 2;
    return { x, y: rect.y + rect.height + GAP };
  }
  if (port) return { x: port.x + GAP, y: port.y };
  const size = sheetNodeSize(source);
  return { x: source.x + size.width + GAP, y: source.y + 24 };
}

/**
 * Shows an output in the sidebar in `kind`'s view: the first such monitor on it, or a new one
 * added and wired. The id of the monitor shown, or null when the sheet refused the new one
 */
export function showOutput(
  engine: NodeCanvasEngine | null,
  from: PortRef,
  kind: SidebarView,
  twin = false
): string | null {
  const store = useSheetStore.getState();
  const reused = wiredMonitor(store, from, kind);
  if (reused) {
    showInSidebar(reused);
    return reused;
  }
  const source = store.nodes.find(n => n.id === from.node);
  if (!source) return null;
  // A built-in chain's definition: nothing is added there
  if (shownReadOnly()) {
    refuse();
    return null;
  }
  const at = landingPoint(engine, from, twin, source);
  const id = store.addNode({ kind }, roughAt({ kind }, at));
  if (
    !useSheetStore
      .getState()
      .connect(from, { node: id, port: MONITOR_IN }, twin ? { fromTwin: true } : {})
  ) {
    useSheetStore.getState().removeNode(id);
    return null;
  }
  if (engine) {
    placeLanding(engine, { node: id, port: MONITOR_IN }, false, at, followPlace(id));
  }
  showInSidebar(id);
  return id;
}
