/**
 * The per-device map of a document's choices (DOCUMENT.md, "The per-device map"): by owner (the
 * approvals' owner: the document's id and its file), two kinds of entry.
 * - **A Save to file node's destination:** keyed by the node's id, its value the file chosen (a
 *   path, or a web file handle).
 * - **A sheet's sidebar pins:** keyed `pins:<sheet id>`, its value the pinned monitors' ids in pin
 *   order, separated by spaces (ids never hold one). No key of a node can be one: a node's id has
 *   no colon. The sidebar's own window has pins of its own, keyed `window-pins:<sheet id>` beside
 *   them, under the same rules. A pin's entry says more of its tab in the id's own letters
 *   (`pinEntry`), so every host keeps it as it keeps an id: a Report's mode, and the lock on the
 *   view shown.
 * Save As copies every entry to the new owner; an open prunes the entries of nodes, sheets and
 * monitors the document doesn't have.
 */
export type SaveBindings<T> = Map<string, Map<string, T>>;

/** Where the sidebar is drawn, each with pins of its own: the page's panel, or its own window */
export type PinsPlace = 'panel' | 'window';

const PINS_PREFIXES: Readonly<Record<PinsPlace, string>> = {
  panel: 'pins:',
  window: 'window-pins:',
};

/** The key of a sheet's pins entry */
export function pinsKey(sheet: string, place: PinsPlace = 'panel'): string {
  return PINS_PREFIXES[place] + sheet;
}

/** The sheet a pins entry is of; null for a destination's key */
function sheetOfPinsKey(key: string): string | null {
  const prefix = Object.values(PINS_PREFIXES).find(p => key.startsWith(p));
  return prefix === undefined ? null : key.slice(prefix.length);
}

export function isPinsKey(key: string): boolean {
  return sheetOfPinsKey(key) !== null;
}

const PIN_MODES = ['edit', 'split', 'preview'] as const;
type PinMode = (typeof PIN_MODES)[number];

/** The longest id a pins value holds */
const PIN_ID_MAX = 64;

/** The end of the entry of the tab its place is locked on */
const PIN_LOCK = '..lock';

/**
 * A pinned monitor as stored: its id, then `..<mode>` when its tab has one, then `..lock` when its
 * place is locked on it. What doesn't fit a pins value's length is left out: the mode first (the
 * tab then starts in its node's), and the lock only when it doesn't fit on its own
 */
export function pinEntry(id: string, mode?: PinMode, locked = false): string {
  const moded = mode ? `${id}..${mode}` : id;
  const forms = locked ? [moded + PIN_LOCK, id + PIN_LOCK, moded] : [moded];
  return forms.find(entry => entry.length <= PIN_ID_MAX) ?? id;
}

/** A stored entry read; `isMonitor` keeps an id that itself ends like a mode or a lock whole */
export function readPinEntry(
  entry: string,
  isMonitor: (id: string) => boolean
): { id: string; mode?: PinMode; locked?: true } {
  const locked = entry.endsWith(PIN_LOCK) && !isMonitor(entry);
  const rest = locked ? entry.slice(0, -PIN_LOCK.length) : entry;
  const mode = isMonitor(rest) ? undefined : PIN_MODES.find(m => rest.endsWith(`..${m}`));
  return {
    id: mode ? rest.slice(0, -mode.length - 2) : rest,
    ...(mode && { mode }),
    ...(locked && { locked }),
  };
}

/** Every form a monitor's pin can be stored in: what a prune keeps of it. Only a Report has modes */
export function pinEntryForms(id: string, report: boolean): string[] {
  const modes = [undefined, ...(report ? PIN_MODES : [])];
  return [...new Set(modes.flatMap(mode => [pinEntry(id, mode), pinEntry(id, mode, true)]))];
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

export function bindingOffer<T>(map: SaveBindings<T>, owner: string, node: string): T | null {
  const split = owner.indexOf(' ');
  if (split < 1 || isPinsKey(node)) return null;
  const prefix = owner.slice(0, split + 1);
  for (const candidate of [...map.keys()].sort()) {
    if (candidate === owner || !candidate.startsWith(prefix)) continue;
    const binding = map.get(candidate)?.get(node);
    if (binding !== undefined) return binding;
  }
  return null;
}

export function bindDestination<T>(map: SaveBindings<T>, owner: string, node: string, file: T) {
  if (!map.has(owner)) map.set(owner, new Map());
  map.get(owner)?.set(node, file);
}

export function unbindDestination<T>(map: SaveBindings<T>, owner: string, node: string) {
  const entries = map.get(owner);
  entries?.delete(node);
  if (!entries?.size) map.delete(owner);
}

export function copyDestinations<T>(map: SaveBindings<T>, from: string, to: string) {
  if (from === to) return;
  for (const [node, file] of map.get(from) ?? []) bindDestination(map, to, node, file);
}

/** A sheet's pins as stored for an owner: none when there's no entry */
export function pinsOf<T>(
  map: SaveBindings<T | string>,
  owner: string,
  sheet: string,
  place?: PinsPlace
): string[] {
  return pinsFromValue(map.get(owner)?.get(pinsKey(sheet, place)));
}

/** A sheet's pins stored for an owner; no pins removes the entry */
export function setPins<T>(
  map: SaveBindings<T | string>,
  owner: string,
  sheet: string,
  pins: readonly string[],
  place?: PinsPlace
) {
  const value = [...new Set(pins)].join(' ');
  const key = pinsKey(sheet, place);
  if (!value) unbindDestination(map, owner, key);
  else if (isPinsValue(value)) bindDestination(map, owner, key, value);
}

/**
 * An owner's entries the document doesn't have go: destinations of nodes not in `live`; with
 * `pins` (each sheet's monitors), pins entries of sheets it doesn't name, and pinned monitors not
 * on their sheet. Without `pins`, the pins entries stay as they are
 */
export function pruneDestinations<T>(
  map: SaveBindings<T>,
  owner: string,
  live: readonly string[],
  pins?: Readonly<Record<string, readonly string[]>>
) {
  const keep = new Set(live);
  for (const [key, value] of [...(map.get(owner) ?? [])]) {
    const sheet = sheetOfPinsKey(key);
    if (sheet === null) {
      if (!keep.has(key)) unbindDestination(map, owner, key);
      continue;
    }
    if (!pins) continue;
    const monitors = Object.prototype.hasOwnProperty.call(pins, sheet)
      ? new Set(pins[sheet])
      : null;
    const kept = monitors ? pinsFromValue(value).filter(id => monitors.has(id)) : [];
    if (kept.length === 0) unbindDestination(map, owner, key);
    else if (kept.join(' ') !== value) bindDestination(map, owner, key, kept.join(' ') as T);
  }
}
