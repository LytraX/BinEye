/**
 * The pinned tabs of the calculator's monitor sidebar, on this device
 * (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): a key of the settings layer with an entry
 * for each sheet, by its id, which holds the panel's pins and those of the sidebar's own window. A
 * sheet's id is its own in every document, so a document needs no identity: an unsaved one's pins are
 * kept too, and two copies of a file have the same.
 * Nothing of it is in the document or its session, so pinning is never an edit.
 */
import type { PinsBackend } from '@features/node-canvas/monitor-sidebar/sidebar-store';
import type { SheetId } from '@shared/tools/words/domain/sheet';
import { isPlainObject } from '@shared/utils/object';
import {
  createSettingsStore,
  settingsHost,
  type SettingsDefinition,
  type SettingsHost,
} from '@utils/store/settings';

export const PINS_KEY = 'tool-words-pins';

/** The sheets whose pins are kept: the last changed */
export const PINNED_SHEETS_MAX = 100;

/** Where a place's pins are in a sheet's entry: the pinned monitors, in their order (`pinEntry`) */
const PLACE_PINS = { panel: 'pins', window: 'windowPins' } as const;
type Place = keyof typeof PLACE_PINS;

/** An entry has the pins of one place at least */
interface SheetPins extends Partial<Record<(typeof PLACE_PINS)[Place], string[]>> {
  /** When the sheet's pins last changed, in milliseconds since 1970 */
  at: number;
}

interface MonitorPins {
  sheets: Record<SheetId, SheetPins>;
}

function isSheetPins(value: unknown): value is SheetPins {
  if (!isPlainObject(value)) return false;
  const lists = Object.values(PLACE_PINS)
    .map(name => value[name])
    .filter(list => list !== undefined);
  return (
    typeof value.at === 'number' &&
    Number.isFinite(value.at) &&
    lists.length > 0 &&
    lists.every(isPinList)
  );
}

function isPinList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(pin => typeof pin === 'string' && pin !== '')
  );
}

function lastChanged(sheets: [SheetId, SheetPins][]): [SheetId, SheetPins][] {
  if (sheets.length <= PINNED_SHEETS_MAX) return sheets;
  // Of the same moment, the same ones go in every window
  const newestFirst = [...sheets].sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : 1));
  const oldestKept = new Set(newestFirst.slice(0, PINNED_SHEETS_MAX).map(([id]) => id));
  return sheets.filter(([id]) => oldestKept.has(id));
}

export const MONITOR_PINS: SettingsDefinition<MonitorPins> = {
  key: PINS_KEY,
  version: 1,
  defaults: () => ({ sheets: {} }),
  entries: [['sheets']],
  fix: ({ sheets }) => ({
    sheets: Object.fromEntries(
      lastChanged(Object.entries(sheets).filter(([, value]) => isSheetPins(value)))
    ),
  }),
};

/** The store of the pins on `host` (the app's; a test gives its own) */
export function createMonitorPinsStore(host: SettingsHost = settingsHost) {
  return createSettingsStore<
    MonitorPins,
    { setPins: (sheet: SheetId, place: Place, pins: readonly string[]) => void }
  >(MONITOR_PINS, host, update => ({
    setPins(sheet, place, pins) {
      // Without pins in either place it's no entry: `fix` leaves it out
      update(({ sheets }) => {
        const entry: SheetPins = { ...sheets[sheet], at: Date.now() };
        if (pins.length) entry[PLACE_PINS[place]] = [...pins];
        else delete entry[PLACE_PINS[place]];
        return { sheets: { ...sheets, [sheet]: entry } };
      });
    },
  }));
}

/** A place's pins as its tabs read and write them: every document is of the same scope */
export function pinsBackend(
  store: ReturnType<typeof createMonitorPinsStore>,
  place: Place = 'panel'
): PinsBackend {
  return {
    scope: () => 'words',
    read: (_scope, sheet) =>
      Promise.resolve(store.getState().sheets[sheet]?.[PLACE_PINS[place]] ?? null),
    write(_scope, sheet, pins) {
      store.getState().setPins(sheet, place, pins);
      return Promise.resolve();
    },
  };
}

const store = createMonitorPinsStore();
export const panelPins = pinsBackend(store);
export const windowPins = pinsBackend(store, 'window');
