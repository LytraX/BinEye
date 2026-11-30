/**
 * Two versions of one chain compared, for the update dialog (bitsmixer-chains.md 2.3, 5.2): what an
 * instance would gain and lose by taking the other version. Pure: the dialog only draws the result.
 *
 * - **Ports**, matched by `port` (1.1): added, removed, renamed, type changed.
 * - **Parameters** shown on the chain, by id: added, removed, default changed (the first target's
 *   value inside, which is what an instance without a value of its own computes with).
 * - **Inside**: the definition's other nodes, by id, as the hash sees them (layout left out), with
 *   the wires into each: changed, added, removed.
 * - **Chains inside**: the nested instances whose version differs, or that came or went.
 * - **What an instance would lose**: the wires on its removed ports and its values of removed
 *   parameters, on the sheets the caller names.
 */
import { canonicalJson, canonicalNode, canonicalWires } from '../../format/bitsmixer/chains';
import type { ChainDoc } from '../../format/bitsmixer/schema';
import { chainRefOf, portIdsOf, type ChainRef, type EdgeEnds } from './chain-edit';

export interface PortFacts {
  port: string;
  name: string;
  type: string;
}

export interface ParamFacts {
  id: string;
  name: string;
}

export interface NestedChange {
  /** The inner instance's node id */
  node: string;
  change: 'changed' | 'added' | 'removed';
  /** The versions it names here and at the source */
  here?: ChainRef;
  source?: ChainRef;
}

export interface VersionDiff {
  ports: {
    added: PortFacts[];
    removed: PortFacts[];
    renamed: { port: string; from: string; to: string }[];
    retyped: { port: string; name: string; from: string; to: string }[];
  };
  params: {
    added: ParamFacts[];
    removed: ParamFacts[];
    defaultChanged: (ParamFacts & { from: unknown; to: unknown })[];
  };
  inside: { changed: number; added: number; removed: number };
  chains: NestedChange[];
  /** The ports and parameters an instance has here and wouldn't have at the source */
  removedPorts: Set<string>;
}

interface Boundary {
  type?: string;
  port?: string;
  name?: string;
  valueType?: string;
}

/** A version's ports, inputs then outputs, each by its id */
export function portsOf(version: ChainDoc): Map<string, PortFacts & { side: 'in' | 'out' }> {
  const out = new Map<string, PortFacts & { side: 'in' | 'out' }>();
  for (const n of version.sheet.nodes as Boundary[]) {
    if ((n.type !== 'chainInput' && n.type !== 'chainOutput') || !n.port) continue;
    out.set(n.port, {
      port: n.port,
      name: n.name ?? n.port,
      type: n.valueType ?? 'bytes',
      side: n.type === 'chainInput' ? 'in' : 'out',
    });
  }
  return out;
}

/** A shown parameter's default: its first target's value inside the definition */
export function promotedDefault(version: ChainDoc, id: string): unknown {
  const p = version.params.find(x => x.id === id);
  const t = p?.targets[0];
  if (!t) return undefined;
  const node = version.sheet.nodes.find(n => n.id === t.node) as
    | { params?: Record<string, unknown> }
    | undefined;
  return node?.params?.[t.param];
}

/** The other nodes inside, by id, each as the hash sees it with the wires into it */
function insideOf(version: ChainDoc): Map<string, string> {
  const wires = canonicalWires(version.sheet) as unknown as (EdgeEnds & { converter?: unknown })[];
  const out = new Map<string, string>();
  for (const n of version.sheet.nodes) {
    if (n.type === 'reroute' || n.type === 'chainInput' || n.type === 'chainOutput') continue;
    const into = wires.filter(w => w.to.node === n.id);
    out.set(n.id, canonicalJson({ node: canonicalNode(n), into }));
  }
  return out;
}

/** What taking `source` would change for an instance of `here` */
export function compareVersions(here: ChainDoc, source: ChainDoc): VersionDiff {
  const a = portsOf(here);
  const b = portsOf(source);
  const ports: VersionDiff['ports'] = { added: [], removed: [], renamed: [], retyped: [] };
  const facts = ({ port, name, type }: PortFacts): PortFacts => ({ port, name, type });
  for (const [port, p] of b) if (!a.has(port)) ports.added.push(facts(p));
  for (const [port, p] of a) {
    const q = b.get(port);
    if (!q) {
      ports.removed.push(facts(p));
      continue;
    }
    if (q.name !== p.name) ports.renamed.push({ port, from: p.name, to: q.name });
    if (q.type !== p.type) ports.retyped.push({ port, name: q.name, from: p.type, to: q.type });
  }

  const params: VersionDiff['params'] = { added: [], removed: [], defaultChanged: [] };
  for (const p of source.params)
    if (!here.params.some(x => x.id === p.id)) params.added.push({ id: p.id, name: p.name });
  for (const p of here.params) {
    if (!source.params.some(x => x.id === p.id)) {
      params.removed.push({ id: p.id, name: p.name });
      continue;
    }
    const from = promotedDefault(here, p.id);
    const to = promotedDefault(source, p.id);
    if (canonicalJson(from ?? null) !== canonicalJson(to ?? null)) {
      const name = source.params.find(x => x.id === p.id)?.name ?? p.name;
      params.defaultChanged.push({ id: p.id, name, from, to });
    }
  }

  const ia = insideOf(here);
  const ib = insideOf(source);
  const inside = { changed: 0, added: 0, removed: 0 };
  for (const [id, json] of ib) {
    if (!ia.has(id)) inside.added++;
    else if (ia.get(id) !== json) inside.changed++;
  }
  for (const id of ia.keys()) if (!ib.has(id)) inside.removed++;

  const nestedOf = (v: ChainDoc) => {
    const m = new Map<string, ChainRef>();
    for (const n of v.sheet.nodes) {
      const r = chainRefOf(n);
      if (r) m.set(n.id, r);
    }
    return m;
  };
  const na = nestedOf(here);
  const nb = nestedOf(source);
  const chains: NestedChange[] = [];
  for (const [node, r] of nb) {
    const was = na.get(node);
    if (!was) chains.push({ node, change: 'added', source: r });
    else if (was.id !== r.id || was.hash !== r.hash)
      chains.push({ node, change: 'changed', here: was, source: r });
  }
  for (const [node, r] of na) if (!nb.has(node)) chains.push({ node, change: 'removed', here: r });

  const now = portIdsOf(source);
  const removedPorts = new Set([...portIdsOf(here)].filter(p => !now.has(p)));
  return { ports, params, inside, chains, removedPorts };
}

/** Whether nothing an instance shows or computes differs (the presentation aside) */
export function diffIsEmpty(d: VersionDiff): boolean {
  return (
    !d.ports.added.length &&
    !d.ports.removed.length &&
    !d.ports.renamed.length &&
    !d.ports.retyped.length &&
    !d.params.added.length &&
    !d.params.removed.length &&
    !d.params.defaultChanged.length &&
    !d.inside.changed &&
    !d.inside.added &&
    !d.inside.removed &&
    !d.chains.length
  );
}

/** One sheet of the document, as the losses are counted on it */
export interface SheetFacts {
  /** Its name, as the words say where a wire was ("Sheet 2") */
  place: string;
  nodes: readonly { id: string; params?: Record<string, unknown> }[];
  edges: readonly EdgeEnds[];
}

export interface LostWire {
  place: string;
  wire: EdgeEnds;
  /** The instance whose port goes */
  instance: string;
}

export interface LostValue {
  place: string;
  instance: string;
  param: string;
  value: unknown;
}

/**
 * What the instances being updated lose on the sheets: each wire on a removed port, and each value
 * set on a removed parameter. `updating(sheet, node)` names the instances that take the version
 */
export function instanceLosses(
  sheets: readonly SheetFacts[],
  updating: (sheet: number, node: string) => boolean,
  removed: ReadonlySet<string>
): { wires: LostWire[]; values: LostValue[] } {
  const wires: LostWire[] = [];
  const values: LostValue[] = [];
  if (!removed.size) return { wires, values };
  sheets.forEach((sheet, k) => {
    for (const e of sheet.edges) {
      for (const end of [e.to, e.from]) {
        if (updating(k, end.node) && removed.has(end.port)) {
          wires.push({ place: sheet.place, wire: e, instance: end.node });
          break;
        }
      }
    }
    for (const n of sheet.nodes) {
      if (!updating(k, n.id)) continue;
      for (const [param, value] of Object.entries(n.params ?? {}))
        if (removed.has(param)) values.push({ place: sheet.place, instance: n.id, param, value });
    }
  });
  return { wires, values };
}
