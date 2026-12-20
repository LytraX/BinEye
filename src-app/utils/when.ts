/** How many midnights there are between a time and now */
export function daysAgo(at: number, now: number): number {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  return Math.round((day(now) - day(at)) / 86_400_000);
}

/** "14:05" */
export function clockText(at: number, locale: string): string {
  return new Date(at).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}
