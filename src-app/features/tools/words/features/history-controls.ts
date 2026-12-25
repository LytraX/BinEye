import { useDialogStore } from '@shared/ui/dialog-system/store';
import { createHistoryControls } from '@features/history/history-controls';
import type { HistoryDirection } from '@features/history/history';
import { isVSCode } from '@utils/system';
import {
  applyHistory,
  finishHistoryTyping,
  flushHistory,
  historyChanges,
  historyTyping,
  historyTypingTarget,
  holdHistory,
  useHistoryStore,
} from '@/words/stores/history';

/** Undoes or redoes a step, but not under a dialog, which asks about the document as it is */
export function runHistory(direction: HistoryDirection): void {
  if (isVSCode || useDialogStore.getState().open) return;
  applyHistory(direction);
}

/**
 * Undo's keys, the gestures and the typing that make steps, and the Edit menu: in the page while Words
 * shows, and in another window that Words draws into
 */
export const { useControls: useHistoryControls, installWindow: installWindowHistory } =
  createHistoryControls({
    history: {
      useStore: useHistoryStore,
      startTyping: historyTyping,
      finishTyping: finishHistoryTyping,
      typingTarget: historyTypingTarget,
      flush: flushHistory,
    },
    run: runHistory,
    gestures: { hold: holdHistory, changes: historyChanges },
  });
