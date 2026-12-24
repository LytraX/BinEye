/**
 * Which pane of the monitor sidebar's window each pinned monitor is in, on this device
 * (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): a key of the settings layer with an entry
 * for each document's sheet that has pins outside the first pane. The pins themselves are in the
 * per-device map (sidebar/pins-host.ts), whose form older versions read too: a value they don't know
 * would make them set the whole map aside.
 */
import { readPlaces, type PanePlaces } from '@features/node-canvas/monitor-sidebar/panes';
import { isPlainObject } from '@shared/utils/object';
import {
  createSettingsStore,
  lastChanged,
  settingsHost,
  type SettingsDefinition,
  type SettingsHost,
} from '@utils/store/settings';

/** The sheets whose panes are kept: the last changed */
const SHEETS_MAX = 100;

interface SheetPlaces {
  /** When they last changed, in milliseconds since 1970 */
  at: number;
  panes: PanePlaces;
}

interface KeptPlaces {
  /** By the document's id and the sheet's (`sheetKey`) */
  sheets: Record<string, SheetPlaces>;
}

function readEntry(value: unknown): SheetPlaces[] {
  if (!isPlainObject(value) || typeof value.at !== 'number' || !Number.isFinite(value.at))
    return [];
  const panes = readPlaces(value.panes);
  return Object.keys(panes).length ? [{ at: value.at, panes }] : [];
}

export const PANE_PLACES: SettingsDefinition<KeptPlaces> = {
  key: 'tool-bitsmixer-panes',
  version: 1,
  defaults: () => ({ sheets: {} }),
  entries: [['sheets']],
  fix: ({ sheets }) => ({
    sheets: lastChanged(
      Object.fromEntries(
        Object.entries(sheets).flatMap(([key, value]) =>
          readEntry(value).map(entry => [key, entry])
        )
      ),
      SHEETS_MAX
    ),
  }),
};

// A document's id has no space
const sheetKey = (doc: string, sheet: string) => `${doc} ${sheet}`;

/** The store on `host` (the app's; a test gives its own) */
export function createPanePlacesStore(host: SettingsHost = settingsHost) {
  return createSettingsStore<
    KeptPlaces,
    {
      setPlaces: (doc: string, sheet: string, panes: PanePlaces) => void;
      changePlaces: (change: (panes: PanePlaces) => PanePlaces) => void;
    }
  >(PANE_PLACES, host, update => ({
    setPlaces(doc, sheet, panes) {
      update(({ sheets }) => ({
        sheets: { ...sheets, [sheetKey(doc, sheet)]: { at: Date.now(), panes } },
      }));
    },
    changePlaces(change) {
      update(({ sheets }) => ({
        sheets: Object.fromEntries(
          Object.entries(sheets).map(([key, entry]) => [
            key,
            { ...entry, panes: change(entry.panes) },
          ])
        ),
      }));
    },
  }));
}

export const usePanePlaces = createPanePlacesStore();

export function placesOf(doc: string, sheet: string): PanePlaces {
  return usePanePlaces.getState().sheets[sheetKey(doc, sheet)]?.panes ?? {};
}
