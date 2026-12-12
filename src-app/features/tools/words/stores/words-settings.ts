/**
 * Words settings (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): the key
 * `tool-words-settings` of the settings layer (`@utils/store/settings`, SETTINGS.md): the storage
 * file on the desktop, `localStorage` on the web; in VS Code, Drag Lock and the PNG scale are VS
 * Code settings (`bineye.words.calculator.*`) and the operations sidebar's state is kept in the
 * extension's `globalState`. Read once when this module loads, over the defaults deeply;
 * written 100 ms after a change; a change made in another window shows at once.
 */
import type { WordsSettings } from '@domain/settings';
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

export const SETTINGS_KEY = 'tool-words-settings';

/** The Export menu's PNG scales */
export const PNG_SCALES = [1, 2, 3, 4] as const;
export const DEFAULT_PNG_SCALE = 2;

export function defaultWordsSettings(): WordsSettings {
  return {
    sheets: {
      calculator: {
        dragLock: true,
        exportPngScale: DEFAULT_PNG_SCALE,
        picker: defaultOpsSidebarSettings(),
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

/** The PNG scale chosen: 2 when the stored one isn't a scale */
export function exportPngScale(settings: WordsSettings): number {
  const scale = settings.sheets.calculator.exportPngScale;
  return PNG_SCALES.some(s => s === scale) ? scale : DEFAULT_PNG_SCALE;
}

export function useExportPngScale(): number {
  return useWordsSettingsStore(exportPngScale);
}

export function toggleCalculatorDragLock() {
  setCalculatorSetting('dragLock', !useWordsSettingsStore.getState().sheets.calculator.dragLock);
}
