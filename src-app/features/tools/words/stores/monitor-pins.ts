/**
 * The pinned tabs of the calculator's monitor sidebar, on this device
 * (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): a key of the settings layer with an entry
 * for each sheet, by its id. A sheet's id is its own in every document, so a document needs no
 * identity: an unsaved one's pins are kept too, and two copies of a file have the same.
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

interface SheetPins {
  /** When the sheet's pins last changed, in milliseconds since 1970 */
  at: number;
  /** Its pinned monitors, in their order (`pinEntry`) */
  pins: string[];
}

interface MonitorPins {
  sheets: Record<SheetId, SheetPins>;
}

function isSheetPins(value: unknown): value is SheetPins {
  return (
    isPlainObject(value) &&
    typeof value.at === 'number' &&
    Number.isFinite(value.at) &&
    Array.isArray(value.pins) &&
    value.pins.length > 0 &&
    value.pins.every(pin => typeof pin === 'string' && pin !== '')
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
    { setPins: (sheet: SheetId, pins: readonly string[]) => void }
  >(MONITOR_PINS, host, update => ({
    setPins(sheet, pins) {
      // Without pins it's no entry: `fix` leaves it out
      update(({ sheets }) => ({
        sheets: { ...sheets, [sheet]: { ...sheets[sheet], at: Date.now(), pins: [...pins] } },
      }));
    },
  }));
}

/** The pins as the sidebar's tabs read and write them: every document is of the same scope */
export function pinsBackend(store: ReturnType<typeof createMonitorPinsStore>): PinsBackend {
  return {
    scope: () => 'words',
    read: (_scope, sheet) => Promise.resolve(store.getState().sheets[sheet]?.pins ?? null),
    write(_scope, sheet, pins) {
      store.getState().setPins(sheet, pins);
      return Promise.resolve();
    },
  };
}

export const monitorPins = pinsBackend(createMonitorPinsStore());
