/** What a recent document's row says, the same on the start screen and in the toolbars' menus */
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { baseName } from '@shared/utils/path';
import { folderOf } from '@utils/dialog-folders';
import { isSandboxed } from '@utils/system';
import { clockText, daysAgo } from '@utils/when';
import { isMissing, useLooks } from './recent-documents';
import type { RecentDocument } from './recent-list';

/** "14:05", "Yesterday", "12 Dec", "12 Dec 2025" */
export function whenText(t: TFunction, at: number, now: number, locale: string): string {
  const days = daysAgo(at, now);
  if (days === 0) return clockText(at, locale);
  if (days === 1) return t('ui.recent.yesterday');
  const date = new Date(at);
  return date.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  });
}

export interface RecentRow {
  name: string;
  folder: string;
  /** When it was opened or saved, or that it's missing, or to be picked again */
  when: string;
  missing: boolean;
}

export function useRecentRow(): (document: RecentDocument) => RecentRow {
  const { t, i18n } = useTranslation();
  useLooks();
  return document => {
    const missing = isMissing(document);
    return {
      name: baseName(document.path),
      folder: folderOf(document.path),
      when: missing
        ? t(isSandboxed ? 'ui.recent.pickAgain' : 'ui.recent.missing')
        : whenText(t, document.at, Date.now(), i18n.resolvedLanguage ?? 'en'),
      missing,
    };
  };
}
