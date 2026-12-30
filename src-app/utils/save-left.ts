import i18n from 'i18next';
import { showSnack } from '@shared/ui/snack';

/** A save that wrote its file, but couldn't remove the one it had written first beside it */
export function sayLeftBeside(path: string): void {
  // One key: a save of a whole folder says it once at a time, not for each file
  showSnack(i18n.t('messages.file.save.leftBeside', { path }), {
    key: 'save-left',
    preventDuplicate: true,
    variant: 'warning',
  });
}
