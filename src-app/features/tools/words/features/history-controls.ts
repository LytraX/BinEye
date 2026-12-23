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
 * A number sheet's fields stay on the sheet and keep the focus after a value is entered, also while
 * bits are pressed: only a text being typed there has an undo of its own
 */
export const documentUndo = (isEditing: boolean) => ({
  'data-document-undo': isEditing ? undefined : true,
});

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
    documentKeys: 'data-document-undo',
    gestures: { hold: holdHistory, changes: historyChanges },
  });
