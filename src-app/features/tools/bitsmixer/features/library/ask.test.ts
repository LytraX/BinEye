import { useDialogStore } from '@shared/ui/dialog-system/store';
import { ask } from './ask';

it('cancels a replaced question and settles the visible one on confirmation', async () => {
  const question = (title: string) =>
    ask({
      title,
      content: title,
      buttons: [{ label: 'OK', value: title }],
      cancel: 'Cancel',
    });
  const first = question('first');
  const second = question('second');
  await expect(first).resolves.toBeNull();
  expect(useDialogStore.getState().title).toBe('second');
  await useDialogStore.getState().onConfirm?.();
  await expect(second).resolves.toBe('second');
});
