/**
 * What a view may read of covered values (view-cover.tsx): its readers ask through `useViewClient`,
 * whose requests name the secrets that this view shows. A reader that asks past it is refused by
 * the engine.
 */
import { createContext, useCallback, useContext } from 'react';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { runtime } from '@/bitsmixer/engine/runtime';
import type { ScopedOptions } from '@/bitsmixer/engine/scoped-client';

interface ViewShows {
  ids: readonly string[];
  cover: () => void;
}

/** Null outside a view that shows a covered value */
export const ViewShowsContext = createContext<ViewShows | null>(null);

export const useViewShows = (): ViewShows | null => useContext(ViewShowsContext);

/** Gives the engine for what a view reads */
export type ViewClient = (options?: Pick<ScopedOptions, 'now'>) => Promise<BmClient>;

export function useViewClient(): ViewClient {
  const shown = useViewShows()?.ids;
  return useCallback(({ now } = {}) => runtime.ensureClient({ now, shown }), [shown]);
}
