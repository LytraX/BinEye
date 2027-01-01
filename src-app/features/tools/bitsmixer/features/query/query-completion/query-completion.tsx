/** The list under the Query field, of the names at the caret (UI.md, "The Query node") */
import { CompletionMenu } from '@/bitsmixer/features/completion/completion-menu';
import type { CompletionState } from './use-completion';

export function QueryCompletion({
  state,
  anchor,
  onPick,
}: {
  state: CompletionState;
  anchor: HTMLElement | null;
  onPick: (text: string, caret: number) => void;
}) {
  if (!state.open || !anchor) return null;
  return (
    <CompletionMenu
      options={state.options}
      active={state.active}
      typed={state.partial.replace(/^\?@\.?/, '')}
      anchor={anchor}
      data={{ 'data-bm-query-completion': true }}
      setActive={at => state.setActive(at)}
      onPick={at => state.pick(at, onPick)}
      onClose={() => state.close()}
    />
  );
}
