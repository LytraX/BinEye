/**
 * The tab's own sheet as the engine has it. A Request is on it, and goes on while a chain of that
 * sheet is open in its place
 */
import type { BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { CoveredSheet } from '@/bitsmixer/features/secrets/covers';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { engineScope } from '@/bitsmixer/stores/open-chain';

/** Null while a chain is open by itself: the engine has that one and no sheet */
export function tabSheet(): BmSheet | null {
  const { sheet, alone } = engineScope();
  return alone ? null : sheet;
}

/** Once the engine has it with its last edit, and what it covers of it is known */
export async function syncedTab(signal: AbortSignal): Promise<CoveredSheet | null> {
  await runtime.whenSynced(signal);
  const sheet = tabSheet();
  if (!sheet) return null;
  const isInside = !!engineScope().prefix;
  return {
    sheet,
    covered: isInside ? await runtime.coveredOnTab() : useEngineStore.getState().covered,
  };
}
