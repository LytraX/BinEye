/**
 * A question in the app's dialog (dialog-system.tsx), as a promise: the value of the button
 * pressed, or null for *Cancel*, Escape or a click outside. The first button is the dialog's main
 * one, unless they are `equal`. With `running`, the main button's work runs with the dialog still
 * open, the button showing it runs and *Cancel* still there: the answer comes when the work ends,
 * null when it's cancelled (its signal aborts). With `runAtOnce`, the work starts as the dialog
 * opens.
 */
import type { ReactNode } from 'react';
import type { ButtonProps } from '@mui/joy';
import { useDialogStore } from './store';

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
  /** No *Cancel* button without it; Escape, a click outside and the close button stay */
  cancel?: string;
  /** The buttons are equal: none is the dialog's main one */
  equal?: boolean;
  /** At the start of the buttons' row: a link to read before answering */
  aside?: ReactNode;
  /**
   * The main button's work, done before the dialog closes. It must not reject: it reports its own
   * failure (the dialog would otherwise never answer). With `false` the dialog stays, to be
   * answered again
   */
  running?: (signal: AbortSignal) => Promise<void> | Promise<false | undefined>;
  /** The work starts as the dialog opens, the main button showing it runs */
  runAtOnce?: boolean;
  /** The window it was asked from, when it isn't the page's own */
  window?: Window;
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
      return config.running(controller.signal).then(done => {
        if (done !== false) answer(controller.signal.aborted ? null : value);
      });
    };
    const main = config.equal ? undefined : config.buttons[0];
    const others = config.equal ? config.buttons : config.buttons.slice(1);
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
      ...(config.running ? { cancelWhileLoading: true } : {}),
      ...(config.cancel ? { cancelText: config.cancel, onCancel: () => answer(null) } : {}),
      ...(config.aside ? { aside: config.aside } : {}),
      ...(config.window ? { window: config.window } : {}),
      // Escape, a click outside, the close button
      onClose,
    });
    if (main && config.running && config.runAtOnce) {
      useDialogStore.getState().setDialogLoading(true);
      void confirm(main.value);
    }
  });
}
