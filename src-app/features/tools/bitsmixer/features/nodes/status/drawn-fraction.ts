import { isLinux } from '@utils/system';

/**
 * How much of a run its ring and its bar show. The Linux app draws its whole window again for each
 * change, which without a graphics card takes half a core at the ten reports a second a run makes:
 * there they move by whole percents.
 */
export const drawnFraction = (done: number, total: number): number | null => {
  if (total <= 0) return null;
  const fraction = Math.min(1, done / total);
  return isLinux ? Math.floor(fraction * 100) / 100 : fraction;
};
