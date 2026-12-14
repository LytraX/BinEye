/** The one line Settings shows of the update check, and when the newest version was read */
import type { TFunction } from 'i18next';
import type { UpdateCheckResult } from '@shared/host/bindings';
import { availableVersion, isNewer, type UpdateState } from './update-state';

/** "Checked today at 14:05.", or nothing for a time that is still to come (the clock was set back) */
function checkedText(t: TFunction, at: number, now: number, locale: string): string {
  if (at <= 0 || at > now) return '';
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const time = new Date(at).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (days === 0) return t('ui.updates.checkedToday', { time });
  if (days === 1) return t('ui.updates.checkedYesterday', { time });
  const date = new Date(at).toLocaleDateString(locale, { dateStyle: 'medium' });
  return t('ui.updates.checkedOn', { date, time });
}

function failureText(t: TFunction, { error, status }: UpdateCheckResult): string {
  switch (error) {
    case 'offline':
      return t('ui.updates.offline');
    case 'timeout':
      return t('ui.updates.timeout');
    case 'http':
      return t('ui.updates.http', { status });
    default:
      return t('ui.updates.invalid');
  }
}

export function updateStatusText(
  t: TFunction,
  {
    state,
    asked,
    current,
    now,
    locale,
  }: {
    state: Pick<UpdateState, 'latest' | 'latestAt'>;
    asked: { running: boolean; failure: UpdateCheckResult | null };
    current: string;
    now: number;
    /** The texts' language, so the date reads like them */
    locale: string;
  }
): string {
  if (asked.running) return t('ui.updates.checking');
  if (asked.failure) return failureText(t, asked.failure);
  const version = availableVersion(state, current);
  if (version) return t('ui.updates.available', { version });
  if (!state.latest) return t('ui.updates.notChecked');
  const says = isNewer(current, state.latest)
    ? t('ui.updates.ahead', { version: state.latest, current })
    : t('ui.updates.newest', { version: current });
  return [says, checkedText(t, state.latestAt, now, locale)].filter(Boolean).join(' ');
}
