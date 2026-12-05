export type SaveBindings<T> = Map<string, Map<string, T>>;

export function bindingOffer<T>(map: SaveBindings<T>, owner: string, node: string): T | null {
  const split = owner.indexOf(' ');
  if (split < 1) return null;
  const prefix = owner.slice(0, split + 1);
  for (const candidate of [...map.keys()].sort()) {
    if (candidate === owner || !candidate.startsWith(prefix)) continue;
    const binding = map.get(candidate)?.get(node);
    if (binding !== undefined) return binding;
  }
  return null;
}

export function bindDestination<T>(map: SaveBindings<T>, owner: string, node: string, file: T) {
  if (!map.has(owner)) map.set(owner, new Map());
  map.get(owner)?.set(node, file);
}

export function unbindDestination<T>(map: SaveBindings<T>, owner: string, node: string) {
  const entries = map.get(owner);
  entries?.delete(node);
  if (!entries?.size) map.delete(owner);
}

export function copyDestinations<T>(map: SaveBindings<T>, from: string, to: string) {
  if (from === to) return;
  for (const [node, file] of map.get(from) ?? []) bindDestination(map, to, node, file);
}

export function pruneDestinations<T>(map: SaveBindings<T>, owner: string, live: readonly string[]) {
  const keep = new Set(live);
  for (const node of map.get(owner)?.keys() ?? []) {
    if (!keep.has(node)) unbindDestination(map, owner, node);
  }
}
