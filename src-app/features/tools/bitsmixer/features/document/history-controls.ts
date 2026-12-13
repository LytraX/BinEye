import { isVSCode } from '@utils/system';
import { createHistoryControls } from '@features/history/history-controls';
import {
  applyHistory,
  finishHistoryTyping,
  flushHistory,
  historyTyping,
  historyTypingTarget,
  useHistoryStore,
  type HistoryDirection,
} from '@/bitsmixer/stores/history';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { actionReplacesField } from '@/bitsmixer/stores/param-action-edit';

export function runHistory(direction: HistoryDirection): void {
  const { busy, reopen } = useDocStore.getState();
  if (isVSCode || busy || reopen) return;
  applyHistory(direction);
}

const controls = createHistoryControls({
  history: {
    useStore: useHistoryStore,
    startTyping: historyTyping,
    finishTyping: finishHistoryTyping,
    typingTarget: historyTypingTarget,
    flush: flushHistory,
  },
  run: runHistory,
  // The Input's hex editor takes keys in a hidden textarea whose own undo is empty: its edits are
  // history steps, so its undo keys are the sheet's
  documentKeys: 'data-bm-input-keys',
  continuesTyping: actionReplacesField,
});

/** The guards in every window drawn into */
export const installHistoryGestureGuards = controls.installGestureGuards;
/** Undo, redo and the typing's steps in the windows drawn into besides the page's */
export const installWindowHistory = controls.installWindow;
/** The same in the page itself, while the tool is shown */
export const useHistoryControls = controls.useControls;
