// How long each fuzz target runs when the whole run has a time to keep (fuzz.mjs --total-minutes)

/**
 * A target's seconds beside its fuzzing: its seeds, its start and the merge of its new inputs into the
 * kept corpus. The long run on the self-hosted runner took 8 s on average, 7 s in the middle and
 * 63 s at most; a longer one than this is taken out of the next targets' time
 */
export const AROUND_SECONDS = 15;

/** Less than this finds nothing new after the seeds */
export const LEAST_SECONDS = 10;

/** One target after another on each of `jobs` places: how many come after each other on the fullest */
export function roundsOf(targets: number, jobs: number): number {
  return Math.ceil(targets / Math.max(1, Math.min(jobs, targets)));
}

/**
 * The seconds each of `targets` can fuzz so that all of them, `jobs` at once, end within `seconds`.
 * Asked again as each target starts, with the targets and the time that are left, it makes up for a
 * merge that took longer. Below `LEAST_SECONDS` there isn't enough time
 */
export function shareOf(targets: number, jobs: number, seconds: number): number {
  return Math.floor(seconds / Math.max(1, roundsOf(targets, jobs))) - AROUND_SECONDS;
}

/** The fewest whole minutes that give each target `LEAST_SECONDS` */
export function leastMinutes(targets: number, jobs: number): number {
  return Math.ceil((roundsOf(targets, jobs) * (LEAST_SECONDS + AROUND_SECONDS)) / 60);
}
