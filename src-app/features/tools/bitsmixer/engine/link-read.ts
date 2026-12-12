/**
 * A linked file the engine couldn't read: what its sources say from then on.
 */
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { isKnownSourceDoc } from '@shared/format/bitsmixer/schema';
import { nodeOfEnginePath } from '@/bitsmixer/stores/open-chain';

function linkedPath(source: SourceRuntime): string | undefined {
  const { ref, resolvedPath } = source;
  if (!isKnownSourceDoc(ref) || ref.kind !== 'file' || ref.mode !== 'linked') return undefined;
  const path = resolvedPath ?? ref.path?.absolute ?? undefined;
  return ref.path?.platform === 'windows' ? path?.replace(/\\/g, '/').toLowerCase() : path;
}

/** Multiple links can share a snapshot, even after the node that opened it has been deleted. */
export function linkReadFailed(nodeId?: string, stamp?: string): void {
  const node = nodeId && nodeOfEnginePath(nodeId);
  const sourceId = node && node.kind === 'file' ? node.source : undefined;
  if (!stamp && !sourceId) return;
  const store = useSourceStore.getState();
  const links = Object.entries(store.sources).filter(
    ([, { ref }]) => isKnownSourceDoc(ref) && ref.kind === 'file' && ref.mode === 'linked'
  );
  const matches = (id: string, s: SourceRuntime) =>
    stamp ? s.fileStamp === stamp : id === sourceId;
  const paths = new Set(
    links.filter(([id, s]) => s.state === 'ready' && matches(id, s)).map(([, s]) => linkedPath(s))
  );
  for (const [id, s] of links) {
    if (s.state !== 'ready') continue;
    if (stamp && s.fileStamp && s.fileStamp !== stamp) continue;
    const path = linkedPath(s);
    if (matches(id, s) || (path && paths.has(path))) {
      store.patch(id, { state: 'changed', value: null, now: undefined });
    }
  }
}
