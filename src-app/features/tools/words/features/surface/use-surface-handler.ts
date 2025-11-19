import { useEffect, useRef, useState } from 'react';
import { useEditPopper } from '@ui/edit-popper';
import { FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { isVSCode } from '@utils/system';
import { useSheetsStore, useCalculatorStore, useBitsStore } from '@/words/stores';
import { SheetRef } from '../sheets/types';

export function useSurfaceHandler() {
  const bitsSheetRef = useRef<SheetRef>(null);
  const calculatorSheetRef = useRef<SheetRef>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const addNewSheetButtonRef = useRef<HTMLDivElement>(null);
  const scrollbarRef = useRef<FlexyScrollbarHandle>(null);
  const sheets = useSheetsStore(state => state.sheets);
  const activeSheetKey = useSheetsStore(state => state.activeSheetKey);
  const removeSheet = useSheetsStore(state => state.removeSheet);
  const updateSheet = useSheetsStore(state => state.updateSheet);
  const setActiveSheet = useSheetsStore(state => state.setActiveSheet);
  const documentFile = useSheetsStore(state => state.documentFile);
  const [isFirstRender, setIsFirstRender] = useState(true);
  const [showingNewSheetPopup, setShowingNewSheetPopup] = useState(false);
  const { openEditPopper, closeEditPopper } = useEditPopper();
  const sheetsArray = Array.from(sheets.entries());
  const activeIndex = activeSheetKey ? sheetsArray.findIndex(([key]) => key === activeSheetKey) : 0;
  const activeSheet = activeSheetKey ? sheets.get(activeSheetKey) : null;
  const hasSheets = sheetsArray.length > 0;

  useEffect(() => {
    if (isFirstRender) {
      requestAnimationFrame(() => {
        setIsFirstRender(false);
      });
    }
  }, [isFirstRender]);

  // Initialize domain store when activeSheetKey changes
  // Handles initial load AND ensures store is initialized if setActiveSheet wasn't called
  // Smart: Only initializes if not already done (prevents double calls on tab switch)
  useEffect(() => {
    const sheet = useSheetsStore.getState().getActiveSheet();
    if (!sheet) return;

    // Check if domain store is already initialized for this sheet
    const currentSheetId = sheet.isCalculatorSheet()
      ? useCalculatorStore.getState().sheetId
      : sheet.isNumberSheet()
        ? useBitsStore.getState().sheetId
        : null;

    if (currentSheetId === sheet.id) {
      // Already initialized (setActiveSheet() called setSheet() synchronously)
      return;
    }

    // Not initialized yet (initial load or direct activeSheetKey change)
    // Initialize domain store now
    if (sheet.isNumberSheet()) {
      useBitsStore.getState().setSheet(sheet);
    } else if (sheet.isCalculatorSheet()) {
      useCalculatorStore.getState().setSheet(sheet);
    }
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

  const handleNewSheetPopupClose = () => {
    setShowingNewSheetPopup(false);
  };

  const handleAddSheet = () => {
    setShowingNewSheetPopup(current => !current);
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
    bitsSheetRef,
    calculatorSheetRef,
    tabsRef,
    addNewSheetButtonRef,
    scrollbarRef,
    sheets,
    activeSheetKey,
    sheetsArray,
    documentFile,
    activeIndex,
    activeSheet,
    showingNewSheetPopup,
    canRemoveLastSheet: !isVSCode,
    hasSheets,
    handleTabChange,
    handleAddSheet,
    handleRemoveSheet,
    handleSheetRename,
    handleNewSheetPopupClose,
  };
}
