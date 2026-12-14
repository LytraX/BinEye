import { constantFits } from '@shared/format/bitsmixer/schema';
import { canConnect } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export type ChainPortType = Parameters<typeof constantFits>[0];

/** A Chain input's or output's new type: the wires and values that don't fit it go */
export function setPortType(nodeId: string, type: ChainPortType): void {
  const store = useSheetStore.getState();
  const node = store.nodes.find(n => n.id === nodeId);
  if (!node || (node.kind !== 'chainInput' && node.kind !== 'chainOutput')) return;
  const patch: Record<string, unknown> = { valueType: type };
  if (node.kind === 'chainInput') {
    for (const field of ['default', 'test'] as const) {
      const value = node.raw[field];
      if (value && (type === 'record' || !constantFits(type, value))) patch[field] = undefined;
    }
  }
  store.setBoundary(nodeId, patch);
  const now = useSheetStore.getState();
  for (const e of now.edges) {
    if (e.from.node !== nodeId && e.to.node !== nodeId) continue;
    // A port of a newer BinEye's node: nothing here says what fits it
    const other = now.nodes.find(n => n.id === (e.from.node === nodeId ? e.to : e.from).node);
    if (other?.kind === 'opaque') continue;
    const others = { ...now, edges: now.edges.filter(x => x !== e) };
    if (!canConnect(others, e.from, e.to)) useSheetStore.getState().disconnect(e.to, e.from);
  }
}
