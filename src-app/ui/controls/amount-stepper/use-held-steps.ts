/**
 * The steps of an arrow key held down. A browser gives keys before all else, so where a step takes
 * longer than the key's repeat (a large sheet), one step a repeat would let nothing else happen, not
 * even the answers to the steps before. The repeats that come meanwhile are one step of so many
 * instead, and a slow step is followed by as long a rest.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** A step drawn within this isn't slow, in ms: two of the screen's frames */
const FAST = 34;

/** What every stepper has waiting */
const waiting = new Set<() => void>();

/** The steps that wait are taken now: what comes next isn't part of the held key */
export function takeHeldSteps(): void {
  for (const take of [...waiting]) take();
}

export function useHeldSteps(step: (steps: number) => void) {
  const latest = useRef(step);
  useLayoutEffect(() => {
    latest.current = step;
  });
  const [held] = useState(() => {
    let steps = 0;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Takes the steps that wait now: before another key, or as the key is let go */
    const take = () => {
      waiting.delete(take);
      const count = steps;
      steps = 0;
      if (count) latest.current(count);
    };
    const turn = () => {
      busy = steps !== 0;
      if (!busy) return;
      const began = performance.now();
      take();
      // After the frame that shows it
      requestAnimationFrame(() => {
        timer = setTimeout(() => {
          const took = performance.now() - began;
          timer = setTimeout(turn, took > FAST ? took : 0);
        }, 0);
      });
    };
    const stop = () => {
      clearTimeout(timer);
      waiting.delete(take);
      busy = false;
      steps = 0;
    };
    return {
      add(delta: 1 | -1) {
        steps += delta;
        waiting.add(take);
        if (busy) return;
        busy = true;
        timer = setTimeout(turn, 0);
      },
      take,
      stop,
    };
  });
  useEffect(() => held.stop, [held]);
  return held;
}
