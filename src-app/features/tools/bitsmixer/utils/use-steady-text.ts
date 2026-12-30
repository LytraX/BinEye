/**
 * A bar's text that doesn't flash (UI.md "The counter's delay"): while a new value's
 * text is still pending, the bar keeps what it showed before, and shows the pending state ("Counting
 * lines…") only once it has lasted STEADY_MS. A short value's count comes in a few milliseconds,
 * so stepping a list of short items never shows it; a large value's does, after half a second.
 *
 * `reset` changes when what's shown is another thing altogether (another source): then nothing
 * is kept from before. `value` changes with each new value of the same one: each has its own delay, or
 * values that come one on another would be one long wait, and the pending state would flash at each.
 */
import { useEffect, useRef, useState } from 'react';

/** How long a pending text waits before it shows */
export const STEADY_MS = 500;

/**
 * What a bar shows: `text` when it isn't `pending`; while it is, the last text shown when it
 * wasn't (empty after a `reset`), until it has waited long enough, then `text` (the pending state)
 */
export function steadyText(text: string, pending: boolean, late: boolean, last: string): string {
  if (!pending || late) return text;
  return last;
}

export function useSteadyText(
  text: string,
  pending: boolean,
  reset: unknown,
  value?: unknown
): string {
  const last = useRef('');
  const resetRef = useRef(reset);
  const [late, setLate] = useState(false);
  if (resetRef.current !== reset) {
    resetRef.current = reset;
    last.current = '';
  }
  useEffect(() => {
    setLate(false);
    if (!pending) return;
    const timer = setTimeout(() => setLate(true), STEADY_MS);
    return () => clearTimeout(timer);
  }, [pending, reset, value]);
  const shown = steadyText(text, pending, late, last.current);
  if (!pending) last.current = text;
  return shown;
}
