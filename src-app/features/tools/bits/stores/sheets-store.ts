import { nanoid } from 'nanoid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createStorageSuperJson } from '@utils/store/zustand';
import { BitsSheet, BitsSheetRecord } from '@data-access/bitssheet';

type BitsSheetId = string;

interface SheetsState {
  sheets: Map<BitsSheetId, BitsSheet>;
  activeSheetKey: BitsSheetId | null;
  addSheet: () => void;
  removeSheet: (id: BitsSheetId) => void;
  updateSheet: (id: BitsSheetId, data: Partial<BitsSheetRecord>) => void;
  setActiveSheet: (id: BitsSheetId | null) => void;
}

export const useSheetsStore = create<SheetsState>()(
  persist(
    (set, get) => ({
      sheets: new Map<BitsSheetId, BitsSheet>(),
      activeSheetKey: null,

      addSheet() {
        set(state => {
          const id = nanoid();
          const sheet = new BitsSheet(0n, 64);
          const newSheets = new Map(state.sheets);
          newSheets.set(id, sheet);
          return { sheets: newSheets, activeSheetKey: id };
        });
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

        if (data.numberDefinitions !== undefined) {
          sheet.numberDefinitions = [...data.numberDefinitions];
        }

        if (data.converters !== undefined) {
          sheet.converters = [...data.converters];
        }

        // Trigger persist by calling set() with the same Map reference
        set({ sheets: get().sheets });
      },

      setActiveSheet(id) {
        set({ activeSheetKey: id });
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
