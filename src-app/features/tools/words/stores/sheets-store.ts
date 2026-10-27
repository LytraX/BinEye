import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import debounce from 'lodash.debounce';
import { match } from 'ts-pattern';
import { isVSCode, vscodeApi } from '@utils/system';
import { numberToAZBase } from '@utils/string';
import { createStorageSuperJson } from '@utils/store/zustand';
import { BitsSheet, BitsSheetRecord } from '@data-access/bitssheet';
import { CalculatorSheet } from '@data-access/calculatorsheet';
import { ScrollMap } from '@data-access/scrollmap';
import { WordsSheet } from '@data-access/types';
import { WordsDocument } from '@domain/fs/words-document';
import {
  SheetId,
  SheetType,
  SheetTypes,
  WordsDocumentData,
} from '@shared/tools/words/domain/sheet';
import { useCalculatorStore } from './calculator-store';
import { useBitsStore } from './bits-store';

interface DocumentFile {
  name: string;
  path?: string;
}

interface SheetsState {
  sheets: Map<SheetId, WordsSheet>;
  activeSheetKey: SheetId | null;
  isUnsaved?: boolean;
  documentFile?: DocumentFile;
}

interface SheetsActions {
  reset(): void;
  addSheet: (type: SheetType) => WordsSheet;
  removeSheet: (id: SheetId) => void;
  updateBitsSheet: (
    id: SheetId,
    data: Partial<BitsSheetRecord>,
    options?: { flash?: boolean; store?: boolean }
  ) => void;
  updateCalculatorSheet: (
    id: SheetId,
    data: Partial<CalculatorSheet>,
    options?: { flash?: boolean; store?: boolean }
  ) => void;
  updateSheet: (
    id: SheetId,
    data: { displayName?: string },
    options?: { flash?: boolean; store?: boolean }
  ) => void;
  setActiveSheet: (id: SheetId | null) => void;
  getActiveSheet: () => WordsSheet | null;
  getSheetName: (type: SheetType, name?: string | null) => string;
  loadWordsDocument: (document: WordsDocumentData, file?: DocumentFile) => void;
  getWordsDocument: () => WordsDocument;
  updateWordsDocumentFileState: (
    file: DocumentFile | undefined,
    isUnsaved: boolean | undefined
  ) => void;
  persistState: () => void;
}

// Flag to prevent circular updates between VS Code and webview
let isUpdatingFromVscode = false;
let vscodeUpdateSuppressTimeout: ReturnType<typeof setTimeout> | null = null;

// Debounced function to send updates to VS Code
const sendVscodeUpdate = debounce((getState: () => SheetsActions) => {
  if (vscodeApi && !isUpdatingFromVscode) {
    const document = getState().getWordsDocument();
    vscodeApi.postMessage({
      type: 'updateDocument',
      data: document.toData(),
    });
  }
}, 300);

/**
 * Points the calculator and bits stores at the given sheets: each store gets the active sheet if
 * it's of its type, otherwise the loaded version of the sheet it already holds (both sheets stay
 * mounted, so a hidden one can still write back).
 */
function syncDomainStores(sheets: Map<SheetId, WordsSheet>, activeSheetKey: SheetId | null) {
  const activeSheet = activeSheetKey ? sheets.get(activeSheetKey) : undefined;
  const calculatorSheet = activeSheet?.isCalculatorSheet()
    ? activeSheet
    : sheets.get(useCalculatorStore.getState().sheetId);
  const bitsSheet = activeSheet?.isNumberSheet()
    ? activeSheet
    : sheets.get(useBitsStore.getState().sheetId);

  if (calculatorSheet?.isCalculatorSheet()) {
    useCalculatorStore.getState().setSheet(calculatorSheet);
  }

  if (bitsSheet?.isNumberSheet()) {
    useBitsStore.getState().setSheet(bitsSheet);
  }
}

export const useSheetsStore = create<SheetsState & SheetsActions>()(
  persist(
    (set, get, api) => ({
      sheets: new Map<SheetId, WordsSheet>(),
      activeSheetKey: null,
      documentFile: undefined,

      reset() {
        set({
          sheets: new Map<SheetId, WordsSheet>(),
          activeSheetKey: null,
          documentFile: undefined,
          isUnsaved: false,
        });
      },

      addSheet(type: SheetType) {
        const id = nanoid();
        const displayName = get().getSheetName(type);
        const sheet = match(type)
          .with(SheetTypes.Number, () => new BitsSheet(id, displayName, 0n, 64, ['integer', 64, 0]))
          .with(SheetTypes.Calculator, () => new CalculatorSheet(id, displayName))
          .exhaustive();
        const sheets = new Map(get().sheets);
        sheets.set(id, sheet);

        let { documentFile } = get();

        if (!documentFile) {
          documentFile = { name: 'Untitled.words.bineye' };
        }

        set({ sheets, activeSheetKey: id, documentFile, isUnsaved: true });

        return sheet;
      },

      removeSheet(id) {
        set(state => {
          const newSheets = new Map(state.sheets);
          newSheets.delete(id);
          const keys = Array.from(newSheets.keys());
          const newActiveSheetKey = keys.length > 0 ? keys[keys.length - 1] : null;

          return { sheets: newSheets, activeSheetKey: newActiveSheetKey, isUnsaved: true };
        });

        // Number Links to this sheet now show their missing-sheet state
        useCalculatorStore.getState().removeBitsSheetReference(id);
      },

      updateBitsSheet(id, data, { flash = false, store = true } = {}) {
        const sheet = get().sheets.get(id);

        if (!sheet) {
          console.warn(`Sheet with id ${id} not found for update.`);
          return;
        }

        if (!sheet.isNumberSheet()) {
          console.warn(`Sheet with id ${id} is not a BitsSheet.`);
          return;
        }

        if (data.displayName !== undefined) {
          sheet.displayName = data.displayName;
        }

        if (data.int !== undefined) {
          sheet.int = data.int;
        }

        if (data.intResolution !== undefined) {
          sheet.intResolution = data.intResolution;
        }

        if (data.focusedBlock !== undefined) {
          sheet.focusedBlock = data.focusedBlock;
        }

        if (data.signMap !== undefined) {
          sheet.signMap = new Map(data.signMap);
        }

        if (data.scrollMap !== undefined) {
          sheet.scrollMap = ScrollMap.fromScrollMap(data.scrollMap);
        }

        if (data.numberDefinitions !== undefined) {
          sheet.numberDefinitions = [...data.numberDefinitions];
        }

        if (data.converters !== undefined) {
          sheet.converters = [...data.converters];
        }

        if (data.flagOptions !== undefined) {
          sheet.flagOptions = [...data.flagOptions];
        }

        if (flash) {
          set(state => ({ sheets: new Map(state.sheets) }));
        }

        if (store) {
          get().persistState();

          if (BitsSheet.dataNeedsStoring(data)) {
            if (isVSCode) {
              // Debounce VS Code updates to prevent infinite loops
              sendVscodeUpdate(get);
            } else {
              set({ isUnsaved: true });
            }
          }
        }
      },

      updateCalculatorSheet(id, data, { flash = false, store = true } = {}) {
        const sheet = get().sheets.get(id);

        if (!sheet) {
          console.warn(`Sheet with id ${id} not found for update.`);
          return;
        }

        if (!sheet.isCalculatorSheet()) {
          console.warn(`Sheet with id ${id} is not a CalculatorSheet.`);
          return;
        }

        if (data.displayName !== undefined) {
          sheet.displayName = data.displayName;
        }

        if (data.zoom !== undefined) {
          sheet.zoom = data.zoom;
        }

        if (data.pan !== undefined) {
          sheet.pan = data.pan;
        }

        if (data.nodes !== undefined) {
          sheet.nodes = [...data.nodes];
        }

        if (flash) {
          set(state => ({ sheets: new Map(state.sheets) }));
        }

        if (store) {
          get().persistState();

          if (CalculatorSheet.dataNeedsStoring(data)) {
            if (isVSCode) {
              // Debounce VS Code updates to prevent infinite loops
              sendVscodeUpdate(get);
            } else {
              set({ isUnsaved: true });
            }
          }
        }
      },

      updateSheet(id, data, { flash = false, store = true } = {}) {
        const sheet = get().sheets.get(id);

        if (!sheet) {
          console.warn(`Sheet with id ${id} not found for update.`);
          return;
        }

        if (data.displayName !== undefined) {
          sheet.displayName = data.displayName;
        }

        if (flash) {
          set(state => ({ sheets: new Map(state.sheets) }));
        }

        if (store) {
          get().persistState();

          if (isVSCode) {
            // Debounce VS Code updates to prevent infinite loops
            sendVscodeUpdate(get);
          } else {
            set({ isUnsaved: true });
          }
        }
      },

      setActiveSheet(id) {
        if (!id) {
          set({ activeSheetKey: id });
          return;
        }

        // Get the sheet that will become active
        const sheet = get().sheets.get(id);

        if (sheet) {
          // Synchronously update calculator/bits store BEFORE updating activeSheetKey
          // This ensures both stores are synchronized when the component re-renders
          if (sheet.isCalculatorSheet()) {
            useCalculatorStore.getState().setSheet(sheet);
          } else if (sheet.isNumberSheet()) {
            useBitsStore.getState().setSheet(sheet);
          }
        }

        // Now update activeSheetKey, triggering component re-render with synchronized stores
        set({ activeSheetKey: id });
      },

      getActiveSheet() {
        const { activeSheetKey, sheets } = get();
        if (activeSheetKey) {
          return sheets.get(activeSheetKey) || null;
        }
        return null;
      },

      getSheetName(type, name) {
        if (name) {
          return name;
        }

        const prefix = match(type)
          .with(SheetTypes.Number, () => 'Number')
          .with(SheetTypes.Calculator, () => 'Calculator')
          .exhaustive();
        const sheets = get().sheets;
        const names = Array.from(sheets.values())
          .filter(s => s.type === type)
          .map(s => s.displayName);
        let i = 1;

        do {
          const letterNum = numberToAZBase(i++);
          name = `${prefix} ${letterNum}`;
        } while (names.includes(name));

        return name;
      },

      loadWordsDocument(document, file) {
        // Set flag to prevent sending updates back to VS Code when loading from it
        isUpdatingFromVscode = true;

        // Cancel any pending VS Code updates since we're loading fresh data
        sendVscodeUpdate.cancel();

        const { activeSheetKey } = get();
        const newSheets = new Map<SheetId, WordsSheet>();
        let newActiveSheetKey: string | null = null;

        for (const sheetData of document.sheets) {
          let sheet: BitsSheet | CalculatorSheet | null = null;

          if (sheetData.type === SheetTypes.Number) {
            sheet = new BitsSheet(
              sheetData.id,
              sheetData.displayName,
              sheetData.int,
              sheetData.intResolution,
              undefined,
              new Map(Object.entries(sheetData.signMap ?? {})),
              undefined,
              sheetData.numberDefinitions,
              sheetData.converters
            );
          } else if (sheetData.type === SheetTypes.Calculator) {
            sheet = new CalculatorSheet(
              sheetData.id,
              sheetData.displayName,
              sheetData.zoom,
              sheetData.pan,
              sheetData.nodes
            );
          } else {
            console.warn('Unknown sheet type');
            continue;
          }

          newSheets.set(sheet.id, sheet);

          if (!activeSheetKey) {
            if (!newActiveSheetKey) {
              newActiveSheetKey = sheet.id;
            }
          } else if (sheet.id === activeSheetKey) {
            newActiveSheetKey = sheet.id;
          }
        }

        if (!newActiveSheetKey) {
          newActiveSheetKey = newSheets.size > 0 ? newSheets.keys().next().value : null;
        }

        set({
          sheets: newSheets,
          activeSheetKey: newActiveSheetKey,
          documentFile: file ?? { name: 'Untitled.words.bineye' },
          isUnsaved: !file?.path,
        });

        // The domain stores may still hold a sheet with the same id from before the load (the
        // same document reopened, or a VS Code update), and the surface handler only initializes
        // them when the sheet id differs. Re-initialize them from the loaded sheets, after the
        // sheets are set so the calculator resolves its Number Link references from them.
        syncDomainStores(newSheets, newActiveSheetKey);

        if (isVSCode) {
          // Clear any existing suppress timeout to avoid race conditions
          if (vscodeUpdateSuppressTimeout) {
            clearTimeout(vscodeUpdateSuppressTimeout);
          }

          // Suppress updates for longer to ensure all reactive effects complete
          vscodeUpdateSuppressTimeout = setTimeout(() => {
            isUpdatingFromVscode = false;
            vscodeUpdateSuppressTimeout = null;
          }, 500);
        }
      },

      getWordsDocument() {
        const document = new WordsDocument();
        document.addSheets(Array.from(get().sheets.values()));
        return document;
      },

      updateWordsDocumentFileState(documentFile, isUnsaved) {
        set({ documentFile, isUnsaved });
      },

      persistState() {
        const opts = api.persist.getOptions();

        if (opts.name) {
          opts.storage?.setItem(opts.name, {
            state: opts.partialize?.({ ...get() }),
            version: opts.version,
          });
        }
      },
    }),
    {
      name: 'bits-sheets-storage',
      version: 1,
      storage: createStorageSuperJson<SheetsState>(),
      partialize: state => ({
        sheets: state.sheets,
        activeSheetKey: state.activeSheetKey,
        documentFile: state.documentFile,
        isUnsaved: state.isUnsaved,
      }),
    }
  )
);

export function useSheetsStoreNumberSheets() {
  const sheets = useSheetsStore(state => state.sheets);
  return Array.from(sheets.values()).filter(sheet => sheet.isNumberSheet());
}
