/**
 * Which of a node's ports have a wire, and on which socket: what a port's strength is drawn by
 * (`BaseNode`'s `wiredPorts`) and which twins always show (`twinSockets`).
 *
 * A node component selects the key, a string, from its store: one wire's change re-renders only
 * the two nodes it ends at, as every other node's key stays equal.
 */
import { nodeEdges, type SocketEdge } from './edges';

type WireSocket = 'side' | 'twin' | 'either';

/** A stable selector key for the inputs, their sources, and the outputs wired on a socket. */
export function wiredPortsKey(
  edges: readonly SocketEdge[],
  nodeId: string,
  socket: WireSocket = 'side'
): string {
  const inputs: [string, string][] = [];
  const outputs = new Set<string>();
  const matches = (twin?: boolean) => socket === 'either' || (socket === 'twin') === !!twin;
  for (const e of nodeEdges(edges, nodeId) as readonly SocketEdge[]) {
    if (e.to.node === nodeId && matches(e.toTwin)) inputs.push([e.to.port, e.from.node]);
    if (e.from.node === nodeId && matches(e.fromTwin)) outputs.add(e.from.port);
  }
  if (!inputs.length && !outputs.size) return '';
  return JSON.stringify([inputs.sort(([a], [b]) => a.localeCompare(b)), [...outputs].sort()]);
}

/** Recovers the directions and the combined set of ports from their selector key. */
export function wiredPortsOf(key: string) {
  const [ins, outs] = key
    ? (JSON.parse(key) as [[string, string][], string[]])
    : ([[], []] as const);
  const inputs = new Map(ins);
  const outputs = new Set(outs);
  return { inputs, outputs, ports: new Set([...inputs.keys(), ...outputs]) };
}
