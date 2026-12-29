/** Undo's and redo's buttons in a tool's file row (`ui/file-toolbar`), with the step in the hover */
import i18n from 'i18next';
import { LuRedo2, LuUndo2 } from 'react-icons/lu';
import type { FileToolbarIcon } from '@ui/file-toolbar/file-toolbar';
import type { HistoryDirection } from './history';
import { historyKeys } from './history-controls';

/** "Undo Move ADD" for a step's name, "Undo" without one */
export function historyLabel(direction: HistoryDirection, step?: string): string {
  return step === undefined
    ? i18n.t('ui.history.' + direction)
    : i18n.t('ui.history.' + direction + 'Step', { step });
}

export function historyButton({
  direction,
  step,
  note,
  disabled = false,
  data,
  run,
}: {
  direction: HistoryDirection;
  /** The name of the step it takes; nothing to take without one */
  step: string | undefined;
  /** Said after the hover's text */
  note?: string;
  disabled?: boolean;
  data?: FileToolbarIcon['data'];
  run: (direction: HistoryDirection) => void;
}): FileToolbarIcon {
  const label = historyLabel(direction, step);
  return {
    label,
    stateHint: [step ? label : null, note].filter(Boolean).join(' '),
    hint:
      i18n.t('ui.history.hint', { label, keys: historyKeys(direction) }) + (note ? ' ' + note : ''),
    disabled: step === undefined || disabled,
    icon: direction === 'undo' ? <LuUndo2 /> : <LuRedo2 />,
    data,
    onClick: () => run(direction),
  };
}
