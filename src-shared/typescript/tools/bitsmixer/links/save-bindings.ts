/**
 * The per-device map of a document's choices (DOCUMENT.md, "The per-device map"): by owner (the
 * approvals' owner: the document's id and its file), two kinds of entry.
 * - **A Save to file node's destination:** keyed by the node's id, its value the file chosen (a
 *   path, or a web file handle).
 * - **A sheet's sidebar pins:** keyed `pins:<sheet id>`, its value the pinned monitors' ids in pin
 *   order, separated by spaces (ids never hold one). No key of a node can be one: a node's id has
 *   no colon. The sidebar's own window has pins of its own, keyed `window-pins:<sheet id>` beside
 *   them, under the same rules. A pinned Report's entry holds its tab's mode too, in the id's own letters
 *   (`pinEntry`), so every host keeps it as it keeps an id.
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

/**
 * A pinned monitor as stored: its id, and with a mode `<id>..<mode>`; the bare id when that
 * would be too long for a pins value
 */
export function pinEntry(id: string, mode?: PinMode): string {
  if (!mode) return id;
  const entry = `${id}..${mode}`;
  return entry.length <= PIN_ID_MAX ? entry : id;
}

/** A stored entry read; `isMonitor` keeps an id that itself ends like a mode whole */
export function readPinEntry(
  entry: string,
  isMonitor: (id: string) => boolean
): { id: string; mode?: PinMode } {
  const mode = PIN_MODES.find(m => entry.endsWith(`..${m}`));
  if (!mode || isMonitor(entry)) return { id: entry };
  return { id: entry.slice(0, -mode.length - 2), mode };
}

/** Every form a Report's pin can be stored in: what a prune keeps of it */
export function reportPinEntries(id: string): string[] {
  return [...new Set([id, ...PIN_MODES.map(mode => pinEntry(id, mode))])];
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
