import type { BmEdge, BmUiNode } from './sheet';
import { unwireTreeCell } from './tree-rows';

export function tidyTreeWires(nodes: BmUiNode[], edges: readonly BmEdge[]): BmUiNode[] {
  if (!nodes.some(node => node.kind === 'tree')) return nodes;
  const sources = new Set(nodes.map(node => node.id));
  const ports = new Map<string, Set<string>>();
  for (const { from, to } of edges) {
    if (!sources.has(from.node)) continue;
    const assigned = ports.get(to.node) ?? new Set<string>();
    assigned.add(to.port);
    ports.set(to.node, assigned);
  }
  let changed = false;
  const next = nodes.map(node => {
    if (node.kind !== 'tree') return node;
    const assigned = ports.get(node.id);
    let repaired = false;
    const rows = node.rows.map(row => {
      let next = row;
      if (
        (row.wiredName || row.bytesPending?.role === 'name') &&
        (!row.wiredName || !assigned?.has(row.id + ':name'))
      )
        next = unwireTreeCell(next, 'name');
      if (
        (row.wiredValue || row.bytesPending?.role === 'value') &&
        (!row.wiredValue || !assigned?.has(row.id + ':value'))
      )
        next = unwireTreeCell(next, 'value');
      repaired ||= next !== row;
      return next;
    });
    changed ||= repaired;
    return repaired ? { ...node, rows } : node;
  });
  return changed ? next : nodes;
}
