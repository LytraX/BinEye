/**
 * Graphs computed beside the sheet's.
 */
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import type { BmGraph } from '@shared/tools/bitsmixer/client/types';

/**
 * A graph with the probes added: other graphs computed beside the sheet's (a chain version's checks,
 * run without drawing it), their ids never a sheet's, their definitions added to the graph's
 */
export function withProbes(graph: BmGraph, probes: Iterable<BmGraph>): BmGraph {
  let out = graph;
  for (const p of probes) {
    out = {
      nodes: { ...out.nodes, ...p.nodes },
      wires: [...(out.wires ?? []), ...(p.wires ?? [])].sort((a, b) =>
        a.to < b.to ? -1 : a.to > b.to ? 1 : 0
      ),
      ...(out.chains || p.chains ? { chains: { ...p.chains, ...out.chains } } : {}),
    };
  }
  return out;
}

export function prefixProbe(graph: BmGraph, prefix: string): BmGraph {
  return {
    ...graph,
    nodes: Object.fromEntries(Object.entries(graph.nodes).map(([id, node]) => [prefix + id, node])),
    wires: (graph.wires ?? []).map(wire => ({
      ...wire,
      from: prefix + wire.from,
      to: prefix + wire.to,
    })),
  };
}

export interface ReportProbe {
  graph: BmGraph;
  sheet: BmSheet;
  sources: Readonly<Record<string, InlineDataDoc>>;
  prefix: string;
}
