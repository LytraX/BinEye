/** What the user answers to “File changed”, for tests, and how often they were asked */
import { useDialogStore } from '@shared/ui/dialog-system/store';

export const asked = { answer: 'Replace' as 'Replace' | 'Save as…' | 'Cancel', times: 0 };

/** Answers each question a moment after it's asked, until the function it gives is called */
export function answering(): () => void {
  Object.assign(asked, { answer: 'Replace', times: 0 });
  let wasOpen = false;
  return useDialogStore.subscribe(({ open, title, onConfirm, onCancel, actions }) => {
    if (open && !wasOpen) {
      asked.times++;
      expect(title).toBe('File changed');
      queueMicrotask(() => {
        if (asked.answer === 'Replace') void onConfirm?.();
        else if (asked.answer === 'Cancel') onCancel?.();
        else void actions?.[0].onAction();
      });
    }
    wasOpen = open;
  });
}
