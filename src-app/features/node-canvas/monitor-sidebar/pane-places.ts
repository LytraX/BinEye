/**
 * Which pane of the monitor sidebar's window each pinned monitor is in, on this device
 * (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): a key of the settings layer for each tool, with
 * an entry for each sheet whose pins were written while there was more than one pane. The pins are
 * elsewhere: BitsMixer's in the per-device map, whose form older versions read too (a value they don't
 * know would make them set the whole map aside), and Words' in a key of their own, so that a change of
 * the panes never writes pins that another BinEye has changed.
 */
import { isPlainObject } from '@shared/utils/object';
import {
  createSettingsStore,
  lastChanged,
  settingsHost,
  type SettingsDefinition,
  type SettingsHost,
} from '@utils/store/settings';
import { readPlaces, type PanePlaces } from './panes';

/** The sheets whose panes are kept: the last changed */
const SHEETS_MAX = 100;

interface SheetPlaces {
  /** When they last changed, in milliseconds since 1970 */
  at: number;
  panes: PanePlaces;
}

interface KeptPlaces {
  /** By the sheet's key, the tool's own */
  sheets: Record<string, SheetPlaces>;
}

function readEntry(value: unknown): SheetPlaces[] {
  if (!isPlainObject(value) || typeof value.at !== 'number' || !Number.isFinite(value.at))
    return [];
  const panes = readPlaces(value.panes);
  return Object.keys(panes).length ? [{ at: value.at, panes }] : [];
}

const definition = (key: string): SettingsDefinition<KeptPlaces> => ({
  key,
  version: 1,
  defaults: () => ({ sheets: {} }),
  entries: [['sheets']],
  fix: ({ sheets }) => ({
    sheets: lastChanged(
      Object.fromEntries(
        Object.entries(sheets).flatMap(([sheet, value]) =>
          readEntry(value).map(entry => [sheet, entry])
        )
      ),
      SHEETS_MAX
    ),
  }),
});

export type PanePlacesStore = ReturnType<typeof createPanePlacesStore>;

/** A tool's store under `key`, on `host` (the app's; a test gives its own) */
export function createPanePlacesStore(key: string, host: SettingsHost = settingsHost) {
  return createSettingsStore<KeptPlaces, { setPlaces: (sheet: string, panes: PanePlaces) => void }>(
    definition(key),
    host,
    update => ({
      // Without any it's no entry: `fix` leaves it out
      setPlaces: (sheet, panes) =>
        update(({ sheets }) => ({ sheets: { ...sheets, [sheet]: { at: Date.now(), panes } } })),
    })
  );
}

export function placesIn(store: PanePlacesStore, sheet: string): PanePlaces {
  return store.getState().sheets[sheet]?.panes ?? {};
}
