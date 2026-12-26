/**
 * The graph of what's shown, the tab's sheet or a chain's definition: how the engine is given it, what
 * comes after a node in it, and what its nodes' cancellations hang on.
 */
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { converterOf } from '@shared/tools/bitsmixer/edit/wires';
import { projectAlone, projectGraph, wireSource } from './graph-glue';
import type { EngineScope } from '@/bitsmixer/stores/open-chain';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { versionViews } from '@/bitsmixer/stores/pin-drafts';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { specOf } from '@shared/tools/bitsmixer/ops';
import type { BmGraph, BmWire } from '@shared/tools/bitsmixer/client/types';
import { converterId, converterReceiver } from '@shared/tools/bitsmixer/projection/converters';
import { valueKeys } from './value-keys';

/**
 * The nodes after `id` (every kind), by the sheet's wires; a wire's converter comes
 * before the node it feeds. A converter's id starts from the node it feeds
 */
export function downstreamOf(sheet: BmSheet, id: string): string[] {
  const out: string[] = [];
  const start = converterReceiver(id)?.node;
  const seen = new Set([id]);
  const queue = [id];
  if (start) {
    seen.add(start);
    out.push(start);
    queue.push(start);
  }
  while (queue.length) {
    const cur = queue.shift() as string;
    for (const e of sheet.edges) {
      if (e.from.node !== cur) continue;
      const conv = converterId(e.to);
      if (!seen.has(conv) && converterOf(sheet, e)) {
        seen.add(conv);
        out.push(conv);
      }
      if (!seen.has(e.to.node)) {
        seen.add(e.to.node);
        out.push(e.to.node);
        queue.push(e.to.node);
      }
    }
  }
  return out;
}

/**
 * The wires into the Reports of a sheet. The engine has none of them, as the page reads a Report's
 * slots and gives the engine its HTML as an input: without them, the keys of a Report and of what
 * comes after it stay the same whatever it reads
 */
function reportWires(sheet: BmSheet): BmWire[] {
  const reports = new Set(sheet.nodes.filter(n => n.kind === 'monitor.report').map(n => n.id));
  return sheet.edges.flatMap(edge => {
    const from = reports.has(edge.to.node) && wireSource(sheet, edge);
    // An end's port is what follows its last dot, and a slot's name may have dots
    const port = edge.to.port.replace(/\./g, '~');
    return from ? [{ from: `${from.node}.${from.port}`, to: `${edge.to.node}.${port}` }] : [];
  });
}

/**
 * The graph the engine computes for a scope: the tab's, or a definition on its own. Each version
 * with a view of its own (a Text view's item or encoding, a copy's probe, kept by `versionViewKey`)
 * is projected with it, whatever level is shown: the engine computes one definition per version,
 * so the view is the same inside every instance, and leaving a level changes nothing the engine has
 * to compute. With `withViews=false`, the projection omits view choices so a change of what is
 * shown cannot restart cancelled upstream work, and has the wires into Reports: it's for
 * `cancellationKeys`, never for the engine.
 */
export function scopeGraph(scope: EngineScope, withViews = true): BmGraph {
  if (!withViews) {
    const work = scope.alone
      ? projectAlone(scope.sheet, undefined, {}, false)
      : projectGraph(scope.sheet, undefined, {}, {}, {}, {}, {}, undefined, {}, {});
    return { ...work, wires: [...(work.wires ?? []), ...reportWires(scope.sheet)] };
  }
  const views = versionViews();
  const graph = scope.alone
    ? projectAlone(scope.sheet, undefined, (scope.base && views.get(scope.base.hash)) || {})
    : projectGraph(scope.sheet);
  if (!graph.chains || !views.size) return graph;
  const chains = useChainsStore.getState();
  let read: ReturnType<typeof chainReadOf> | null = null;
  let projected: BmGraph['chains'] | null = null;
  for (const [hash, view] of views) {
    if (!graph.chains[hash]) continue;
    const version = chains.versions.find(v => v.hash === hash);
    if (!version) continue;
    read ??= chainReadOf(chains.versions, chains.unreadable);
    projected ??= { ...graph.chains };
    projected[hash] = projectDefinition(version, read, specOf, view);
  }
  return projected ? { ...graph, chains: projected } : graph;
}

export function levelKey(scope: EngineScope): string {
  return `${scope.base?.hash ?? ''}:${scope.prefix}`;
}

// Within an instance, only its inputs and calling parameters affect all of its nodes.
export function cancellationKeys(graph: BmGraph, prefix: string): Record<string, string> {
  const inputs: string[] = [];
  let level = graph;
  for (const id of prefix.split('/').filter(Boolean)) {
    const instance = level.nodes[id];
    if (instance?.type !== 'chain') return {};
    const body = graph.chains?.[instance.chain];
    if (!body) return {};
    const calling = { ...instance, chain: '' };
    inputs.push(valueKeys({ ...level, nodes: { ...level.nodes, [id]: calling } })[id]);
    level = { ...body, nodes: body.nodes as BmGraph['nodes'], chains: graph.chains };
  }
  const keys = valueKeys(level);
  if (!inputs.length) return keys;
  return Object.fromEntries(
    Object.entries(keys).map(([id, key]) => [id, JSON.stringify([...inputs, key])])
  );
}
