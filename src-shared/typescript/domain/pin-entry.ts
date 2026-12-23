/**
 * A pinned monitor of a monitor sidebar as every host stores it: its id with, in the id's own
 * letters, what its tab adds: a mode of its own, and the lock of the place it's shown in. So what
 * keeps a list of ids keeps an entry as it keeps an id.
 */

/** The longest id a pins value holds */
const PIN_ID_MAX = 64;

/** The end of the entry of the tab its place is locked on */
const PIN_LOCK = '..lock';

export interface PinEntry<Mode extends string> {
  id: string;
  mode?: Mode;
  locked?: true;
}

/**
 * A pinned monitor as stored: its id, then `..<mode>` when its tab has one, then `..lock` when its
 * place is locked on it. What doesn't fit a pins value's length is left out: the mode first (the
 * tab then starts in its node's), and the lock only when it doesn't fit on its own
 */
export function pinEntry(id: string, mode?: string, locked = false): string {
  const moded = mode ? `${id}..${mode}` : id;
  const forms = locked ? [moded + PIN_LOCK, id + PIN_LOCK, moded] : [moded];
  return forms.find(entry => entry.length <= PIN_ID_MAX) ?? id;
}

/**
 * A stored entry read, with one of the `modes` a tab can have; `isMonitor` keeps an id that itself
 * ends like a mode or a lock whole
 */
export function readPinEntry<Mode extends string>(
  entry: string,
  isMonitor: (id: string) => boolean,
  modes: readonly Mode[]
): PinEntry<Mode> {
  const locked = entry.endsWith(PIN_LOCK) && !isMonitor(entry);
  const rest = locked ? entry.slice(0, -PIN_LOCK.length) : entry;
  const mode = isMonitor(rest) ? undefined : modes.find(m => rest.endsWith(`..${m}`));
  return {
    id: mode ? rest.slice(0, -mode.length - 2) : rest,
    ...(mode && { mode }),
    ...(locked && { locked }),
  };
}

/** A pins entry's value read: its ids, once each; none for a value that isn't a list of ids */
export function pinsFromValue(value: unknown): string[] {
  if (typeof value !== 'string' || !isPinsValue(value)) return [];
  return [...new Set(value.split(' ').filter(Boolean))];
}

/** A valid pins value: ids of letters, digits, `.`, `_` and `-`, separated by single spaces */
export function isPinsValue(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,64}( [A-Za-z0-9._-]{1,64})*$/.test(value);
}
