/**
 * A question in the app's dialog (`@shared/ui/dialog-system`), as a promise: the value of the button
 * pressed, or null for *Cancel*, Escape or a click outside. The first button is the dialog's main
 * one.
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
    const onClose = () => answer(null);
    const unsubscribe = useDialogStore.subscribe(state => {
      if (!state.open || state.onClose !== onClose) settle(null);
    });
    const answer = (value: T | null) => {
      if (answered) return;
      settle(value);
      closeDialog();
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
            onConfirm: () => answer(main.value),
          }
        : {}),
      actions: others.map(b => ({
        text: b.label,
        ...(b.color ? { color: b.color } : {}),
        onAction: () => answer(b.value),
      })),
      cancelText: config.cancel,
      onCancel: () => answer(null),
      // Escape, a click outside, the close button
      onClose,
    });
  });
}
