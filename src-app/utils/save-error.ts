import i18n from 'i18next';
import type { SaveFileResult } from './filesystem';

/** Why a save failed, where the host says it */
export function saveErrorText(saved?: Pick<SaveFileResult, 'error' | 'keptAt'>): string {
  const key = `messages.file.save.${String(saved?.error)}`;
  return i18n.t(i18n.exists(key) ? key : 'messages.file.save.error', { path: saved?.keptAt });
}
