/** What a promise gives within a time; null when it fails or takes longer */
export const inTime = <T>(given: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([
    given.catch(() => null),
    new Promise<null>(resolve => setTimeout(() => resolve(null), ms)),
  ]);
