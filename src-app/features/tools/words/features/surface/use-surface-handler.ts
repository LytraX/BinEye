import { useEffect, useRef, useState } from 'react';
import { FlexyScrollbarHandle } from '@ui/flexy-scrollbar/flexy-scrollbar';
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
  const tabsRef = useRef<HTMLDivElement>(null);
  const addNewSheetButtonRef = useRef<HTMLDivElement>(null);
  const scrollbarRef = useRef<FlexyScrollbarHandle>(null);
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

  const handleTabChange = (index: number) => {
    const sheet = sheets[index];

    if (!sheet) {
      return;
    }

    setActiveSheet(sheet.id);
  };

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
    tabsRef,
    addNewSheetButtonRef,
    scrollbarRef,
    sheets,
    activeSheetKey,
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
