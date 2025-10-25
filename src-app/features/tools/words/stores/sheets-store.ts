import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import debounce from 'lodash.debounce';
import { numberToAZBase } from '@utils/string';
import { createStorageSuperJson } from '@utils/store/zustand';
import { BitsSheet, BitsSheetRecord } from '@data-access/bitssheet';
import { ScrollMap } from '@data-access/scrollmap';
import { WordsDocumentData } from '@shared/tools/words/domain/sheet';
import { WordsDocument } from '@domain/fs/words-document';
import { isVSCode, vscodeApi } from '@utils/system';

type BitsSheetId = string;

interface DocumentFile {
  name: string;
  path?: string;
}

interface SheetsState {
  sheets: Map<BitsSheetId, BitsSheet>;
  activeSheetKey: BitsSheetId | null;
  isUnsaved?: boolean;
  documentFile?: DocumentFile;
}

interface SheetsActions {
  reset(): void;
  addSheet: () => BitsSheet;
  removeSheet: (id: BitsSheetId) => void;
  updateSheet: (
    id: BitsSheetId,
    data: Partial<BitsSheetRecord>,
    options?: { flash?: boolean; store?: boolean }
  ) => void;
  setActiveSheet: (id: BitsSheetId | null) => void;
  getActiveSheet: () => BitsSheet | null;
  getSheetName: (name?: string | null) => string;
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

export const useSheetsStore = create<SheetsState & SheetsActions>()(
  persist(
    (set, get, api) => ({
      sheets: new Map<BitsSheetId, BitsSheet>(),
      activeSheetKey: null,
      documentFile: undefined,

      reset() {
        set({
          sheets: new Map<BitsSheetId, BitsSheet>(),
          activeSheetKey: null,
          documentFile: undefined,
          isUnsaved: false,
        });
      },

      addSheet() {
        const id = nanoid();
        const displayName = get().getSheetName();
        let { documentFile } = get();
        const sheet = new BitsSheet(id, displayName, 0n, 64, ['integer', 64, 0]);
        const sheets = new Map(get().sheets);
        sheets.set(id, sheet);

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

      setActiveSheet(id) {
        set({ activeSheetKey: id });
      },

      getActiveSheet() {
        const { activeSheetKey, sheets } = get();
        if (activeSheetKey) {
          return sheets.get(activeSheetKey) || null;
        }
        return null;
      },

      getSheetName(name) {
        if (name) {
          return name;
        }

        const sheets = get().sheets;
        const names = Array.from(sheets.values()).map(s => s.displayName);
        let i = 1;

        do {
          const letterNum = numberToAZBase(i++);
          name = `Number ${letterNum}`;
        } while (names.includes(name));

        return name;
      },
      loadWordsDocument(document, file) {
        // Set flag to prevent sending updates back to VS Code when loading from it
        isUpdatingFromVscode = true;

        // Cancel any pending VS Code updates since we're loading fresh data
        sendVscodeUpdate.cancel();

        const { activeSheetKey } = get();
        const newSheets = new Map<BitsSheetId, BitsSheet>();
        let newActiveSheetKey: string | null = null;

        for (const sheetData of document.sheets) {
          const sheet = new BitsSheet(
            sheetData.id,
            sheetData.displayName,
            BigInt(sheetData.int),
            sheetData.intResolution
          );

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
