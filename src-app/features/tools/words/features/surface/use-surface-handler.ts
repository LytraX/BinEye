import { useEffect, useRef, useState } from 'react';
import { useEditPopper } from '@ui/edit-popper';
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
  const bitsSheetRef = useRef<SheetRef>(null);
  const calculatorSheetRef = useRef<SheetRef>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const addNewSheetButtonRef = useRef<HTMLDivElement>(null);
  const scrollbarRef = useRef<FlexyScrollbarHandle>(null);
  const sheets = useSheetList();
  const activeSheetKey = useActiveSheetId();
  const documentFile = useDocumentFile();
  const [isFirstRender, setIsFirstRender] = useState(true);
  const [showingNewSheetPopup, setShowingNewSheetPopup] = useState(false);
  const { openEditPopper, closeEditPopper } = useEditPopper();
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

  const handleTabChange = (_event: React.SyntheticEvent | null, value: string | number | null) => {
    if (typeof value === 'number') {
      const sheet = sheets[value];

      if (!sheet) {
        return;
      }

      setActiveSheet(sheet.id);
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

        renameSheet(sheetId, newName);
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
