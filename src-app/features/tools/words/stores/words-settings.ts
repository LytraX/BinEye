/**
 * Words settings (docs/en/architecture/formats/OTHER_PERSISTED_DATA.md): the key
 * `tool-words-settings` of the settings layer (`@utils/store/settings`, SETTINGS.md): the storage
 * file on the desktop, `localStorage` on the web, VS Code's configuration in VS Code
 * (`bineye.words.calculator.*`). Read once when this module loads, over the defaults deeply;
 * written 100 ms after a change; a change made in another window shows at once.
 */
import type { WordsSettings } from '@domain/settings';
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
  return { sheets: { calculator: { dragLock: true, exportPngScale: DEFAULT_PNG_SCALE } } };
}

export const WORDS_SETTINGS: SettingsDefinition<WordsSettings> = {
  key: SETTINGS_KEY,
  version: 1,
  defaults: defaultWordsSettings,
  fix(value) {
    const { calculator } = value.sheets;
    if (PNG_SCALES.some(s => s === calculator.exportPngScale)) return value;
    return { sheets: { calculator: { ...calculator, exportPngScale: DEFAULT_PNG_SCALE } } };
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
}

/** The store of Words' settings on `host` (the app's; a test gives its own) */
export function createWordsSettingsStore(host: SettingsHost = settingsHost) {
  return createSettingsStore<WordsSettings, WordsSettingsActions>(WORDS_SETTINGS, host, update => ({
    setCalculatorSetting(key, value) {
      update(s => ({
        sheets: { ...s.sheets, calculator: { ...s.sheets.calculator, [key]: value } },
      }));
    },
  }));
}

export const useWordsSettingsStore = createWordsSettingsStore();

export function useWordsSettings(): WordsSettings {
  return { sheets: useWordsSettingsStore(state => state.sheets) };
}

export function setCalculatorSetting<K extends keyof CalculatorSettings>(
  key: K,
  value: CalculatorSettings[K]
) {
  useWordsSettingsStore.getState().setCalculatorSetting(key, value);
}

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
