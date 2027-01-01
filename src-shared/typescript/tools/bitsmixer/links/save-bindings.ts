/**
 * The per-device map of a document's choices (DOCUMENT.md, "The per-device map"): by owner (the
 * approvals' owner: the document's id and its file), these kinds of entry.
 * - **A Save to file node's destination:** keyed by the node's id, its value the file chosen (a
 *   path, or a web file handle).
 * - **A Save to file node’s folder:** keyed `folder:<node id>`, its value a path or directory handle.
 * - **A sheet's sidebar pins:** keyed `pins:<sheet id>`, its value the pinned monitors' ids in pin
 *   order, separated by spaces (ids never hold one). No key of a node can be one: a node's id has
 *   no colon. The sidebar's own window has pins of its own, keyed `window-pins:<sheet id>` beside
 *   them, under the same rules. A pin's entry says more of its tab in the id's own letters
 *   (`pinEntry`, domain/pin-entry.ts), so every host keeps it as it keeps an id: a Report's mode, and the lock on the
 *   view shown.
 * - **The document's `.env` file:** keyed `secrets:file`, on the desktop and on the web.
 * - **The secrets on this device that it may use:** keyed `secrets:device`, on the desktop alone;
 *   their ids as the pins' are.
 *
 * VS Code has the last two in a file of its own (`secret-choices.ts` there).
 * Save As copies every entry to the new owner, whose own pins, `.env` file and secrets go first; an
 * open prunes the entries of nodes, sheets and monitors the document doesn't have.
 */
import { isPinsValue, pinEntry, pinsFromValue } from '../../../domain/pin-entry';

const FOLDER = 'folder:';
export const folderKey = (node: string) => FOLDER + node;
export const isFolderKey = (key: string) => key.startsWith(FOLDER);

/** The key of the `.env` file, as the desktop's host has it too (`kSecretsKey`, Links.h) */
export const SECRETS_KEY = 'secrets:file';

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

/** The modes a Report's tab can have of its own */
export const REPORT_MODES = ['edit', 'split', 'preview'] as const;

/** Every form a monitor's pin can be stored in: what a prune keeps of it. Only a Report has modes */
export function pinEntryForms(id: string, report: boolean): string[] {
  const modes = [undefined, ...(report ? REPORT_MODES : [])];
  return [...new Set(modes.flatMap(mode => [pinEntry(id, mode), pinEntry(id, mode, true)]))];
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
  // The file saved over may have pins of its own, also on sheets that have none now, and a .env file
  for (const key of [...(map.get(to)?.keys() ?? [])])
    if (isPinsKey(key) || key === SECRETS_KEY) unbindDestination(map, to, key);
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
  const keep = new Set(live.flatMap(node => [node, folderKey(node)]));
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
