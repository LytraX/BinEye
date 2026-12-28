/**
 * Which values the engine works out for another: everything before it in the graph, through the chains'
 * instances, so that two nodes of an instance, or two of its outputs, aren't taken for one another.
 */
import type { BmChain, BmGraph, BmWire } from './types';

/** An output as a request names it: a node inside an instance by its path (`n5/rev`) */
export interface ValueEnd {
  node: string;
  port?: string;
}

type Level = BmGraph | BmChain;
type LevelNode = Level['nodes'][string];

const nodeOf = (end: string) => end.slice(0, end.lastIndexOf('.'));
const portOf = (end: string) => end.slice(end.lastIndexOf('.') + 1);
const nameOf = ({ node, port }: ValueEnd) => `${node}.${port ?? ''}`;

export class ValueNeeds {
  private readonly made = new Map<string, ReadonlySet<string>>();
  private readonly wiresInto = new Map<Level, Map<string, BmWire[]>>();

  private readonly graph: BmGraph;

  constructor(graph: BmGraph) {
    this.graph = graph;
  }

  /** Whether `what` is worked out from `other` */
  has(what: ValueEnd, other: ValueEnd): boolean {
    let before = this.made.get(nameOf(what));
    if (!before) this.made.set(nameOf(what), (before = this.before(what)));
    return before.has(nameOf(other)) || before.has(nameOf({ node: other.node }));
  }

  /** One run gives both: an instance's outputs can come from different nodes */
  isSameRun(one: ValueEnd, other: ValueEnd): boolean {
    if (one.node !== other.node) return false;
    return one.port === other.port || this.at(one.node)?.node?.type !== 'chain';
  }

  private before(what: ValueEnd): ReadonlySet<string> {
    const found = new Set<string>();
    const seen = new Set<string>();
    const open = [what];
    for (let end = open.pop(); end; end = open.pop()) {
      for (const next of this.sources(end)) {
        const name = nameOf(next);
        if (seen.has(name)) continue;
        seen.add(name);
        found.add(name);
        if (this.at(next.node)?.node?.type !== 'chain') found.add(nameOf({ node: next.node }));
        open.push(next);
      }
    }
    return found;
  }

  /** The level a path's last node is in, and that node */
  private at(path: string) {
    const names = path.split('/');
    const id = names.pop() ?? '';
    let level: Level = this.graph;
    let prefix = '';
    for (const name of names) {
      const node: LevelNode | undefined = level.nodes[name];
      const inside: BmChain | undefined =
        node?.type === 'chain' ? this.graph.chains?.[node.chain] : undefined;
      if (!inside) return null;
      level = inside;
      prefix += name + '/';
    }
    return { level, prefix, id, node: level.nodes[id] };
  }

  private into(level: Level): Map<string, BmWire[]> {
    let wires = this.wiresInto.get(level);
    if (!wires) {
      this.wiresInto.set(level, (wires = new Map<string, BmWire[]>()));
      const add = (id: string, w: BmWire) => wires?.set(id, [...(wires.get(id) ?? []), w]);
      for (const w of level.wires ?? []) {
        add(nodeOf(w.to), w);
        if (w.chip) add(w.chip.id, w);
      }
    }
    return wires;
  }

  private sources({ node: path, port }: ValueEnd): ValueEnd[] {
    const place = this.at(path);
    if (!place) return [];
    const { level, prefix, id, node } = place;
    const fromEnd = (end: string) => ({ node: prefix + nodeOf(end), port: portOf(end) });
    const wired = this.into(level).get(id) ?? [];
    if (node?.type === 'chain') {
      const inside = this.graph.chains?.[node.chain];
      const given = inside?.outputs.filter(o => port === undefined || o.port === port) ?? [];
      return given.flatMap(o =>
        o.from ? [{ node: `${path}/${nodeOf(o.from)}`, port: portOf(o.from) }] : []
      );
    }
    if (node?.type === 'chainInput')
      return [
        ...this.outside(prefix, node.port),
        ...(node.defaultFrom ? [fromEnd(node.defaultFrom)] : []),
      ];
    const chips = wired.flatMap(w =>
      w.chip && w.chip.id !== id ? [{ node: prefix + w.chip.id }] : []
    );
    // A chain's parameter given by a wire is that of the nodes it stands for
    const params = 'params' in level ? level.params : [];
    const given = params.filter(p => p.targets.some(target => nodeOf(target) === id));
    return [
      ...wired.map(w => fromEnd(w.from)),
      ...chips,
      ...given.flatMap(p => this.outside(prefix, p.id)),
    ];
  }

  /** What is wired into a port of the instance that a level is inside of */
  private outside(prefix: string, port: string): ValueEnd[] {
    const place = this.at(prefix.slice(0, -1));
    if (!place) return [];
    return (this.into(place.level).get(place.id) ?? [])
      .filter(w => w.to === `${place.id}.${port}`)
      .flatMap(w => [
        { node: place.prefix + nodeOf(w.from), port: portOf(w.from) },
        ...(w.chip ? [{ node: place.prefix + w.chip.id }] : []),
      ]);
  }
}
