/**
 * The value that is typed now, before it is sent: the other places that show it have it at once,
 * and nothing is worked out for it until then
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import type { VariablesRead } from '@shared/format/bitsmixer/variables';
import { valueSet } from '@shared/tools/bitsmixer/edit/variables-edits';
import { useVariables } from '@/bitsmixer/stores/variables';

export interface ValuePlace {
  group: string;
  variable: string;
  environment: string;
}

interface Draft extends ValuePlace {
  text: string;
  /** The field it is typed in */
  by: string;
}

export const useValueDraft = create<{ draft: Draft | null }>(() => ({ draft: null }));

export function typeValue(draft: Draft): void {
  useValueDraft.setState({ draft });
}

export function endTyping(by: string): void {
  if (useValueDraft.getState().draft?.by === by) useValueDraft.setState({ draft: null });
}

/** The text that is typed for a value in another field than this one */
export const useTypedElsewhere = (at: ValuePlace | null, by: string): string | null =>
  useValueDraft(({ draft }) =>
    draft &&
    at &&
    draft.by !== by &&
    draft.group === at.group &&
    draft.variable === at.variable &&
    draft.environment === at.environment
      ? draft.text
      : null
  );

/** The document's variables with what is typed now */
export function useVariablesTyped(): VariablesRead {
  const read = useVariables(s => s.read);
  const draft = useValueDraft(s => s.draft);
  return useMemo(() => {
    const typed = draft && valueSet(read, draft, draft.text);
    return typed && 'variables' in typed ? typed.variables : read;
  }, [read, draft]);
}
