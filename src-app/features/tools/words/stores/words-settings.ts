import { useSnapshot } from 'valtio';
import { persist } from 'valtio-persist';
import { WordsSettings } from '@domain/settings';

const { store } = await persist<WordsSettings>(
  {
    sheets: {
      calculator: {
        dragLock: false,
      },
    },
  },
  'tool-words-settings'
);

export function useWordsSettings() {
  return useSnapshot(store);
}

export function toggleCalculatorDragLock() {
  // Direct, efficient mutation
  store.sheets.calculator.dragLock = !store.sheets.calculator.dragLock;
}

type CalculatorKeys = keyof (typeof store)['sheets']['calculator'];

export function setCalculatorSetting<K extends CalculatorKeys>(
  key: K,
  value: (typeof store)['sheets']['calculator'][K]
) {
  // Direct mutation
  store.sheets.calculator[key] = value;
}

export { store as wordsSettings };
