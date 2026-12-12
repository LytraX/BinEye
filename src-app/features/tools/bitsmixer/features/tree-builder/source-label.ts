/**
 * The words for what's wired into a row's name or value.
 */
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nodeTitle, outputLabel } from '../nodes/node-look';

export interface TreeSourceLabel {
  title: string;
  portLabel?: string;
}

export function treeSourceLabel(
  state: ReturnType<typeof useSheetStore.getState>,
  node: string,
  port: string
): TreeSourceLabel | null {
  const edge = state.edges.find(wire => wire.to.node === node && wire.to.port === port);
  const source = state.nodes.find(candidate => candidate.id === edge?.from.node);
  if (!source || !edge) return null;
  const title = nodeTitle(source);
  const label = outputLabel(source, edge.from.port);
  return { title, ...(label !== title && { portLabel: label }) };
}
