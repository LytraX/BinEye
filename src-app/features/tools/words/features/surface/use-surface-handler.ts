import { useEffect, useRef, useState } from 'react';
import { isVSCode } from '@utils/system';
import {
  removeSheet,
  renameSheet,
  setActiveSheet,
  showActiveSheet,
  useActiveSheetId,
  useDocumentFile,
  useSheetList,
} from '@/words/stores';
import { SheetRef } from '../sheets/types';

export function useSurfaceHandler() {
  const calculatorSheetRef = useRef<SheetRef>(null);
  const addNewSheetButtonRef = useRef<HTMLButtonElement>(null);
  const sheets = useSheetList();
  const activeSheetKey = useActiveSheetId();
  const documentFile = useDocumentFile();
  const [isFirstRender, setIsFirstRender] = useState(true);
  const [showingNewSheetPopup, setShowingNewSheetPopup] = useState(false);
  const activeIndex = activeSheetKey ? sheets.findIndex(sheet => sheet.id === activeSheetKey) : 0;
  const activeSheet = sheets[activeIndex] ?? null;
  const hasSheets = sheets.length > 0;

  useEffect(() => {
    if (isFirstRender) {
      requestAnimationFrame(() => {
        setIsFirstRender(false);
      });
    }
  }, [isFirstRender]);

  // Point the domain store at the active sheet: on start (the restored session), and when the
  // active sheet changes without setActiveSheet (a new or removed sheet)
  useEffect(() => {
    showActiveSheet();
  }, [activeSheetKey]);

  const handleNewSheetPopupClose = () => {
    setShowingNewSheetPopup(false);
  };

  const handleAddSheet = () => {
    setShowingNewSheetPopup(current => !current);
  };

  const handleRemoveSheet = (sheetId: string) => {
    removeSheet(sheetId);
  };

  /** The strip checks the name (trimmed, not empty, changed) and its popper */
  const handleSheetRename = (sheetId: string, displayName: string) => {
    renameSheet(sheetId, displayName);
  };

  return {
    isFirstRender,
    calculatorSheetRef,
    addNewSheetButtonRef,
    sheets,
    activeSheetKey,
    documentFile,
    activeSheet,
    showingNewSheetPopup,
    canRemoveLastSheet: !isVSCode,
    hasSheets,
    handleTabChange: setActiveSheet,
    handleAddSheet,
    handleRemoveSheet,
    handleSheetRename,
    handleNewSheetPopupClose,
  };
}
