/**
 * Each engine node's value key (UI.md, "Status and results"): a hash of the node
 * as the engine has it and of everything upstream of it (the wires into it, their chips, and the
 * keys of the nodes they come from), as the engine's own run key is made (ENGINE.md,
 * "Generations, cancel, states and progress"). A node's value can change only when its key does:
 * an edit elsewhere on the sheet (a node added or deleted, another branch changed) leaves it as
 * it was, so what the page shows of the node stays as it is, with nothing asked again.
 */
import type { BmGraph, BmWire } from '@shared/tools/bitsmixer/client/types';
import { walkDeep, type DeepWalk } from '@shared/utils/deep-walk';

/** A 53-bit string hash (cyrb53), as 14 hex digits */
export function graphValueHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/**
 * In the keys of the secrets' nodes, and so of all that is made with them: a secret can't be guessed
 * from a key by trying values, wherever a key goes
 */
const SALT = globalThis.crypto.getRandomValues(new Uint32Array(4)).join('.');

const nodeOf = (end: string) => end.slice(0, end.lastIndexOf('.'));

/** Every node's value key; the graph has no loops (the sheet refuses them) */
export function valueKeys(graph: BmGraph): Record<string, string> {
  const into = new Map<string, BmWire[]>();
  for (const w of graph.wires ?? []) {
    const to = nodeOf(w.to);
    const list = into.get(to);
    if (list) list.push(w);
    else into.set(to, [w]);
  }
  const keys: Record<string, string> = {};
  const visiting = new Set<string>();
  const definitionKeys = new Map<string, string>();
  const definitionKey = (id: string): string => {
    const cached = definitionKeys.get(id);
    if (cached !== undefined) return cached;
    const definition = graph.chains?.[id];
    if (!definition) return '-';
    definitionKeys.set(id, 'loop');
    const nested = Object.values(definition.nodes).flatMap(n =>
      n.type === 'chain' ? [definitionKey(n.chain)] : []
    );
    const key = graphValueHash(JSON.stringify([definition, nested]));
    definitionKeys.set(id, key);
    return key;
  };
  function* keyOf(id: string): DeepWalk<string, string> {
    const node = graph.nodes[id];
    if (!node) return '-';
    // A loop can't be in the engine's graph; should one come, it ends here rather than recursing
    if (visiting.has(id)) return 'loop';
    visiting.add(id);
    const wires: string[] = [];
    for (const w of into.get(id) ?? []) {
      const from = nodeOf(w.from);
      const key = yield from;
      wires.push(
        JSON.stringify([w.to.slice(id.length), key, w.from.slice(from.length), w.chip ?? null])
      );
    }
    wires.sort();
    visiting.delete(id);
    const key = graphValueHash(
      (node.type === 'input' && node.secret ? SALT : '') +
        JSON.stringify(node) +
        '\n' +
        wires.join('\n') +
        (node.type === 'chain' ? definitionKey(node.chain) : '')
    );
    keys[id] = key;
    return key;
  }
  for (const id of Object.keys(graph.nodes))
    if (keys[id] === undefined) walkDeep(keyOf(id), keyOf, from => keys[from]);
  return keys;
}

/** A window may address a named port or an inner engine id under its instance. */
export function windowValueKey(
  keys: Record<string, string>,
  node: string,
  port?: string | null
): string | undefined {
  const slash = node.indexOf('/');
  const root = slash < 0 ? node : node.slice(0, slash);
  const key = keys[root];
  if (key === undefined) return undefined;
  return slash < 0 && !port ? key : graphValueHash(JSON.stringify([key, node, port]));
}
