import { useEffect, useRef, useState } from 'react';
import { useEditPopper } from '@ui/edit-popper';
import { isVSCode } from '@utils/system';
import { useBitsStore, useSheetsStore } from '@/words/stores';
import { SheetRef } from './features/sheet/types';

export function useWordsHandler() {
  const sheetRef = useRef<SheetRef>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const sheets = useSheetsStore(state => state.sheets);
  const activeSheetKey = useSheetsStore(state => state.activeSheetKey);
  const addSheet = useSheetsStore(state => state.addSheet);
  const removeSheet = useSheetsStore(state => state.removeSheet);
  const updateSheet = useSheetsStore(state => state.updateSheet);
  const setActiveSheet = useSheetsStore(state => state.setActiveSheet);
  const documentFile = useSheetsStore(state => state.documentFile);
  const setSheet = useBitsStore(state => state.setSheet);
  const [isFirstRender, setIsFirstRender] = useState(true);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const sheetsArray = Array.from(sheets.entries());
  const activeIndex = activeSheetKey ? sheetsArray.findIndex(([key]) => key === activeSheetKey) : 0;
  const hasSheets = sheetsArray.length > 0;

  useEffect(() => {
    if (isFirstRender) {
      requestAnimationFrame(() => {
        setIsFirstRender(false);
      });
    }
  }, [isFirstRender]);

  useEffect(() => {
    const sheet = useSheetsStore.getState().getActiveSheet();

    if (!sheet) {
      return;
    }

    useBitsStore.getState().setSheet(sheet);
  }, [activeSheetKey]);

  const handleTabChange = (_event: React.SyntheticEvent | null, value: string | number | null) => {
    if (typeof value === 'number') {
      const selectedKey = sheetsArray[value]?.[0] || null;
      const sheet = selectedKey ? sheets.get(selectedKey) : null;

      if (!sheet || !selectedKey) {
        return;
      }

      setActiveSheet(selectedKey);
    }
  };

  const handleAddSheet = () => {
    const sheet = addSheet();
    setSheet(sheet);

    sheetRef.current?.reset();
  };

  const handleRemoveSheet = (sheetId: string) => (event: React.MouseEvent) => {
    event.stopPropagation();
    removeSheet(sheetId);
  };

  const handleSheetRename = (sheetId: string, currentName: string) => (event: React.MouseEvent) => {
    event.stopPropagation();

    openEditPopper({
      anchorEl: event.currentTarget as HTMLElement,
      defaultValue: currentName,
      onConfirm: value => {
        const newName = value.trim();

        if (!newName) {
          return {
            valid: false,
            error: 'Sheet name cannot be empty.',
          };
        }

        if (newName === currentName) {
          return;
        }

        updateSheet(sheetId, { displayName: newName }, { flash: true });
      },
      onClose: () => {
        closeEditPopper();
      },
    });
  };

  return {
    isFirstRender,
    sheetRef,
    tabsRef,
    sheets,
    activeSheetKey,
    sheetsArray,
    documentFile,
    activeIndex,
    canRemoveLastSheet: !isVSCode,
    hasSheets,
    handleTabChange,
    handleAddSheet,
    handleRemoveSheet,
    handleSheetRename,
  };
}
