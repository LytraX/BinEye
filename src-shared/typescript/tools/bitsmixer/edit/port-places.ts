/** How far down its node each port is, before the node is drawn */
import type { NodeSize } from '@shared/docs/drawing-layout';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { showsOutput } from '@shared/tools/bitsmixer/projection/request';
import type { Wired } from '@shared/tools/bitsmixer/param-rows';
import { NODE_HEADER } from './node-rows';
import { hasEnvironmentRow, REQUEST_ROW, rowsOf, VARIABLES_ROW } from './node-sizes';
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
/** A Request's `{{name}}` are under its address and what goes with it */
const NAMES_TOP = 80;
/** A variable's output is beside its row */
const VARIABLES_TOP = 43;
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

/** How far down a node of `height`, with these ports `wired`, its port is */
export function portHeight(node: BmUiNode, height: number, wired?: Wired): NodeSize['portY'] {
  const isWired = (port: string) => !!wired?.has(port);
  const all = portsOf(node);
  const ports =
    node.kind === 'request.http'
      ? all.filter(({ id, direction }) => direction === 'in' || showsOutput(id, node, isWired))
      : all;
  const rowOf = (port: string, side: 'in' | 'out') => {
    const row = ports.filter(p => p.direction === side).findIndex(p => p.id === port);
    return row < 0 ? 0 : row;
  };
  if (node.kind === 'reroute') return () => height / 2;
  const rows = rowsOf(node, wired);
  // A folded or hidden parameter has no port to ask for: the middle, so the answer is a number
  if (rows) return port => rows.ports.get(port) ?? (NODE_HEADER + height) / 2;
  const header = HEADER_PORTS[node.kind];
  const outs = ports.filter(p => p.direction === 'out').length;
  return (port, side) => {
    const row = rowOf(port, side);
    if (header) return header.top + row * header.row;
    if (node.kind === 'variables')
      return VARIABLES_TOP + (row + (hasEnvironmentRow(node) ? 1 : 0)) * VARIABLES_ROW;
    if (node.kind === 'request.http' && side === 'in' && row > 0)
      return NAMES_TOP + row * REQUEST_ROW;
    if (side === 'in')
      return (
        (VIEWS.has(node.kind) && node.kind !== 'monitor.save' ? VIEW_IN_TOP : IN_TOP) + row * IN_ROW
      );
    const below = outs - 1 - row;
    return height - OUT_FOOT - below * (node.kind === 'monitor.tree' ? PIN_ROW : OUT_ROW);
  };
}
