/**
 * Words settings (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): the key
 * `tool-words-settings` of the settings layer (`@utils/store/settings`, SETTINGS.md): the storage
 * file on the desktop, `localStorage` on the web; in VS Code, `dragLock` and the PNG scale are VS
 * Code settings (`bineye.words.calculator.*`) and the sidebars' state is kept in the
 * extension's `globalState`. Read once when this module loads, over the defaults deeply;
 * written 100 ms after a change; a change made in another window shows at once.
 */
import type { WordsSettings } from '@domain/settings';
import { DEFAULT_PNG_SCALE, pngScaleOf } from '@features/node-canvas/export/png-scales';
import {
  defaultMonitorSidebarSettings,
  readMonitorSidebarSettings,
  type MonitorSidebarSettings,
} from '@features/node-canvas/monitor-sidebar/monitor-sidebar-settings';
import {
  defaultOpsSidebarSettings,
  readOpsSidebarSettings,
  type SetOpsSidebarSetting,
} from '@features/node-canvas/picker/ops-sidebar-settings';
import {
  createSettingsStore,
  settingsHost,
  type SettingsDefinition,
  type SettingsHost,
} from '@utils/store/settings';
import { useSelected } from '@utils/store/shown-value';

export const SETTINGS_KEY = 'tool-words-settings';

export function defaultWordsSettings(): WordsSettings {
  return {
    sheets: {
      calculator: {
        dragLock: true,
        exportPngScale: DEFAULT_PNG_SCALE,
        picker: defaultOpsSidebarSettings(),
        sidebar: defaultMonitorSidebarSettings(),
      },
    },
  };
}

export const WORDS_SETTINGS: SettingsDefinition<WordsSettings> = {
  key: SETTINGS_KEY,
  version: 1,
  defaults: defaultWordsSettings,
  fix(value) {
    const { calculator } = value.sheets;
    return {
      sheets: {
        calculator: {
          ...calculator,
          exportPngScale: exportPngScale(value),
          picker: readOpsSidebarSettings(calculator.picker),
          sidebar: readMonitorSidebarSettings(calculator.sidebar),
        },
      },
    };
  },
  vscode: {
    'words.calculator.dragLock': { path: ['sheets', 'calculator', 'dragLock'] },
    'words.calculator.exportPngScale': { path: ['sheets', 'calculator', 'exportPngScale'] },
  },
};

type CalculatorSettings = WordsSettings['sheets']['calculator'];

interface WordsSettingsActions {
  setCalculatorSetting: <K extends keyof CalculatorSettings>(
    key: K,
    value: CalculatorSettings[K]
  ) => void;
  setSidebarSetting: SetOpsSidebarSetting;
  setMonitorsSetting: <K extends keyof MonitorSidebarSettings>(
    key: K,
    value: MonitorSidebarSettings[K]
  ) => void;
}

/** The store of Words' settings on `host` (the app's; a test gives its own) */
export function createWordsSettingsStore(host: SettingsHost = settingsHost) {
  return createSettingsStore<WordsSettings, WordsSettingsActions>(WORDS_SETTINGS, host, update => ({
    setCalculatorSetting(key, value) {
      update(s => ({
        sheets: { ...s.sheets, calculator: { ...s.sheets.calculator, [key]: value } },
      }));
    },
    setSidebarSetting(key, value) {
      update(({ sheets }) => {
        const picker = { ...sheets.calculator.picker, [key]: value };
        return { sheets: { ...sheets, calculator: { ...sheets.calculator, picker } } };
      });
    },
    setMonitorsSetting(key, value) {
      update(({ sheets }) => {
        const sidebar = { ...sheets.calculator.sidebar, [key]: value };
        return { sheets: { ...sheets, calculator: { ...sheets.calculator, sidebar } } };
      });
    },
  }));
}

export const useWordsSettingsStore = createWordsSettingsStore();

export function setCalculatorSetting<K extends keyof CalculatorSettings>(
  key: K,
  value: CalculatorSettings[K]
) {
  useWordsSettingsStore.getState().setCalculatorSetting(key, value);
}

export const setCalculatorSidebarSetting: SetOpsSidebarSetting = (key, value) =>
  useWordsSettingsStore.getState().setSidebarSetting(key, value);

export function setMonitorsSetting<K extends keyof MonitorSidebarSettings>(
  key: K,
  value: MonitorSidebarSettings[K]
) {
  useWordsSettingsStore.getState().setMonitorsSetting(key, value);
}

/** The PNG scale chosen: 2 when the stored one isn't a scale */
export function exportPngScale(settings: WordsSettings): number {
  return pngScaleOf(settings.sheets.calculator.exportPngScale);
}

export function useExportPngScale(): number {
  return useSelected(useWordsSettingsStore, exportPngScale);
}

export function toggleCalculatorDragLock() {
  setCalculatorSetting('dragLock', !useWordsSettingsStore.getState().sheets.calculator.dragLock);
}
