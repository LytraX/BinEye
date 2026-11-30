/**
 * A question in the app's dialog (`@shared/ui/dialog-system`), as a promise: the value of the button
 * pressed, or null for *Cancel*, Escape or a click outside. The first button is the dialog's main
 * one. With `running`, the main button's work runs with the dialog still open, the button showing
 * it runs and *Cancel* still there: the answer comes when the work ends, null when it's cancelled
 * (its signal aborts) or fails. With `runAtOnce`, the work starts as the dialog opens.
 */
import type { ReactNode } from 'react';
import type { ButtonProps } from '@mui/joy';
import { useDialogStore } from '@shared/ui/dialog-system/store';

export interface AskButton<T> {
  label: string;
  value: T;
  color?: ButtonProps['color'];
}

export interface AskConfig<T> {
  title: string;
  content: ReactNode;
  icon?: 'info' | 'warning' | 'error' | 'success' | 'prompt';
  buttons: readonly AskButton<T>[];
  cancel: string;
  /** The main button's work, done before the dialog closes */
  running?: (signal: AbortSignal) => Promise<void>;
  /** The work starts as the dialog opens, the main button showing it runs */
  runAtOnce?: boolean;
}

export function ask<T>(config: AskConfig<T>): Promise<T | null> {
  const { openDialog, closeDialog } = useDialogStore.getState();
  return new Promise(resolve => {
    let answered = false;
    const settle = (value: T | null) => {
      if (answered) return;
      answered = true;
      unsubscribe();
      resolve(value);
    };
    const controller = new AbortController();
    const onClose = () => answer(null);
    const unsubscribe = useDialogStore.subscribe(state => {
      if (state.open && state.onClose === onClose) return;
      if (!answered) controller.abort();
      settle(null);
    });
    const answer = (value: T | null) => {
      if (answered) return;
      if (value === null) controller.abort();
      settle(value);
      closeDialog();
    };
    const confirm = (value: T) => {
      if (!config.running) return answer(value);
      // A failed work answers as a cancel: the work says why itself
      return config.running(controller.signal).then(
        () => answer(controller.signal.aborted ? null : value),
        () => answer(null)
      );
    };
    const [main, ...others] = config.buttons;
    openDialog({
      title: config.title,
      content: config.content,
      ...(config.icon ? { icon: config.icon } : {}),
      ...(main
        ? {
            confirmText: main.label,
            confirmButtonProps: main.color ? { color: main.color } : {},
            onConfirm: () => confirm(main.value),
          }
        : {}),
      actions: others.map(b => ({
        text: b.label,
        ...(b.color ? { color: b.color } : {}),
        onAction: () => answer(b.value),
      })),
      cancelText: config.cancel,
      ...(config.running ? { cancelWhileLoading: true } : {}),
      onCancel: () => answer(null),
      // Escape, a click outside, the close button
      onClose,
    });
    if (main && config.running && config.runAtOnce) {
      useDialogStore.getState().setDialogLoading(true);
      void confirm(main.value);
    }
  });
}
