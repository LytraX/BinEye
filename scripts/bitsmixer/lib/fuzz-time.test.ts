/** @jest-environment node */
// The long fuzz run's time (fuzz.mjs --total-minutes): whatever the number of targets and of places,
// the run ends in its minutes, also when some merges take long. A run is played here with a clock
// of its own, each target started as fuzz.mjs starts it
import { AROUND_SECONDS, LEAST_SECONDS, leastMinutes, roundsOf, shareOf } from './fuzz-time';

const TOTAL = 240 * 60;

/** When the last of `targets` ends, and the shortest time one of them fuzzed */
function play(targets: number, jobs: number, seconds: number, around: (k: number) => number) {
  const planned = shareOf(targets, jobs, seconds);
  const places = Array.from({ length: Math.min(jobs, targets) }, () => 0);
  let least = planned;
  for (let k = 0; k < targets; k++) {
    const place = places.indexOf(Math.min(...places));
    const now = Math.min(planned, shareOf(targets - k, jobs, seconds - places[place]));
    const fuzzed = Math.max(LEAST_SECONDS, now);
    least = Math.min(least, fuzzed);
    places[place] += fuzzed + around(k);
  }
  return { end: Math.max(...places), least, planned };
}

describe('the time of a long fuzz run', () => {
  it('is shared by the rounds, the merges counted in', () => {
    expect(roundsOf(265, 7)).toBe(38);
    expect(shareOf(265, 7, TOTAL)).toBe(Math.floor(TOTAL / 38) - AROUND_SECONDS);
    // Ten minutes for each target is more than the job has, before any merge
    expect(roundsOf(265, 7) * 600).toBeGreaterThan(300 * 60);
    // Fewer targets than places are one round
    expect(roundsOf(3, 12)).toBe(1);
  });

  it.each([1, 2, 6, 7, 8, 12])('ends in its minutes with %i at once', jobs => {
    for (const targets of [1, 5, 203, 260, 265, 266, 400]) {
      const { end, planned } = play(targets, jobs, TOTAL, () => AROUND_SECONDS);
      expect(planned).toBeGreaterThanOrEqual(LEAST_SECONDS);
      expect(end).toBeLessThanOrEqual(TOTAL);
      // And uses them: what's left over is under a second a round
      expect(end).toBeGreaterThan(TOTAL - roundsOf(targets, jobs));
    }
  });

  it('ends in them too when merges take longer than was counted', () => {
    // One in five takes a minute
    const { end, least, planned } = play(265, 7, TOTAL, k => (k % 5 ? 8 : 63));
    expect(end).toBeLessThanOrEqual(TOTAL + 63 - AROUND_SECONDS);
    expect(least).toBeGreaterThan(planned / 2);
    // All of them do
    const slow = play(265, 7, TOTAL, () => 63);
    expect(slow.end).toBeLessThanOrEqual(TOTAL + 63 - AROUND_SECONDS);
    expect(slow.least).toBeGreaterThanOrEqual(LEAST_SECONDS);
  });

  it('says how many minutes are the fewest', () => {
    const least = leastMinutes(265, 7);
    expect(shareOf(265, 7, least * 60)).toBeGreaterThanOrEqual(LEAST_SECONDS);
    expect(shareOf(265, 7, (least - 1) * 60)).toBeLessThan(LEAST_SECONDS);
  });
});
