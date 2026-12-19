/** How far down its node each port is, before the node is drawn */
import type { NodeSize } from '@shared/docs/drawing-layout';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { NODE_HEADER } from './node-rows';
import { rowsOf } from './node-sizes';
import { portsOf } from './wires';

/**
 * Where a node's ports are, as measured-node-sizes.json has them: the inputs under the title, a
 * row each; the outputs at the foot. The Diff's ports and the Report's output are under its
 * header; an op's and a chain's are in its rows (node-rows.ts)
 */
const IN_TOP = 45;
/** A view's inputs, under its header */
const VIEW_IN_TOP = 40;
const IN_ROW = 31;
const OUT_FOOT = 22;
const OUT_ROW = 24;
/** A Tree view's pins, a port each */
const PIN_ROW = 28;
const HEADER_PORTS: Partial<Record<BmUiNode['kind'], { top: number; row: number }>> = {
  'monitor.diff': { top: 69, row: 22 },
  'monitor.report': { top: 41, row: 24 },
};

export const VIEWS: ReadonlySet<BmUiNode['kind']> = new Set([
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.check',
  'monitor.entropy',
  'monitor.diff',
  'monitor.report',
  'monitor.image',
  'monitor.save',
]);

/** How far down a node of `height` its port is */
export function portHeight(node: BmUiNode, height: number): NodeSize['portY'] {
  const ports = portsOf(node);
  const rowOf = (port: string, side: 'in' | 'out') => {
    const row = ports.filter(p => p.direction === side).findIndex(p => p.id === port);
    return row < 0 ? 0 : row;
  };
  if (node.kind === 'reroute') return () => height / 2;
  const rows = rowsOf(node);
  // A parameter folded away under More options: the middle of the body, where the canvas has it
  if (rows) return port => rows.ports.get(port) ?? (NODE_HEADER + height) / 2;
  const header = HEADER_PORTS[node.kind];
  const outs = ports.filter(p => p.direction === 'out').length;
  return (port, side) => {
    const row = rowOf(port, side);
    if (header) return header.top + row * header.row;
    if (side === 'in')
      return (
        (VIEWS.has(node.kind) && node.kind !== 'monitor.save' ? VIEW_IN_TOP : IN_TOP) + row * IN_ROW
      );
    const below = outs - 1 - row;
    return height - OUT_FOOT - below * (node.kind === 'monitor.tree' ? PIN_ROW : OUT_ROW);
  };
}
