import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { copyChain, newChainId } from '@shared/tools/bitsmixer/chain-edit';
import { useChainsStore } from './chains';
import { useLibraryStore } from './library-store';

export function newChainCopy(version: ChainDoc): ChainDoc {
  const names = new Set(useChainsStore.getState().versions.map(v => v.card.name));
  for (const entry of useLibraryStore.getState().entries ?? []) {
    if (entry.ok) names.add(entry.chain.card.name);
  }
  return copyChain(version, newChainId(), names);
}
