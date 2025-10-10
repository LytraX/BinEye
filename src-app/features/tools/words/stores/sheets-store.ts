import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { numberToAZBase } from '@utils/string';
import { createStorageSuperJson } from '@utils/store/zustand';
import { BitsSheet, BitsSheetRecord } from '@data-access/bitssheet';
import { ScrollMap } from '@data-access/scrollmap';

type BitsSheetId = string;

interface SheetsState {
  sheets: Map<BitsSheetId, BitsSheet>;
  activeSheetKey: BitsSheetId | null;
  addSheet: () => BitsSheet;
  removeSheet: (id: BitsSheetId) => void;
  updateSheet: (id: BitsSheetId, data: Partial<BitsSheetRecord>) => void;
  setActiveSheet: (id: BitsSheetId | null) => void;
  getActiveSheet: () => BitsSheet | null;
  getSheetName: (name?: string | null) => string;
  persistState: () => void;
}

export const useSheetsStore = create<SheetsState>()(
  persist(
    (set, get, api) => ({
      sheets: new Map<BitsSheetId, BitsSheet>(),
      activeSheetKey: null,

      addSheet() {
        const id = nanoid();
        const displayName = get().getSheetName();
        const sheet = new BitsSheet(id, displayName, 0n, 64, ['integer', 64, 0]);
        const sheets = new Map(get().sheets);
        sheets.set(id, sheet);

        set({ sheets, activeSheetKey: id });

        return sheet;
      },

      removeSheet(id) {
        set(state => {
          const newSheets = new Map(state.sheets);
          newSheets.delete(id);
          const keys = Array.from(newSheets.keys());
          const newActiveSheetKey = keys.length > 0 ? keys[keys.length - 1] : null;

          return { sheets: newSheets, activeSheetKey: newActiveSheetKey };
        });
      },

      updateSheet(id, data) {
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

        get().persistState();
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
      }),
    }
  )
);
