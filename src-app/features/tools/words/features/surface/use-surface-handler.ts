import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSheetClosePrompt } from '@ui/tab-strip';
import { nextFrame } from '@utils/next-frame';
import { isVSCode } from '@utils/system';
import { nameTaken } from '@shared/utils/names';
import {
  moveSheet,
  removeSheet,
  renameSheet,
  setActiveSheet,
  showActiveSheet,
  useActiveSheetId,
  useDocumentFile,
  useSheetList,
} from '@/words/stores';
import { selectSheet, useDocumentStore } from '@/words/stores/document-store';
import { numberSheetHasContent } from '@shared/tools/words/edit/number-sheet';
import { numberLinkCount } from '@shared/tools/words/edit/sheets';
import { SheetRef } from '../sheets/types';

export function useSurfaceHandler() {
  const { t } = useTranslation();
  const promptClose = useSheetClosePrompt();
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
      void nextFrame().then(() => setIsFirstRender(false));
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

  const confirmClose = (id: string, proceed: () => void) => {
    const document = useDocumentStore.getState();
    const sheet = selectSheet(document, id);
    if (!sheet) return;
    const hasContent =
      sheet.type === 'number'
        ? numberSheetHasContent(sheet)
        : sheet.nodes.length > 0 || !!sheet.frames?.length || sheet.extra !== undefined;
    const count = sheet.type === 'number' ? numberLinkCount(document, id) : 0;
    if (!hasContent && count === 0) {
      proceed();
      return;
    }
    let message = t(hasContent ? 'tools.words.closeSheet' : 'tools.words.closeSheetQuestion', {
      name: sheet.displayName,
    });
    if (count > 0) message += ` ${t('tools.words.closeSheetLinks', { count })}`;
    promptClose(message, proceed);
  };

  /** A name another sheet has is refused; the strip checks the rest (trimmed, not empty, changed) */
  const handleSheetRename = (sheetId: string, displayName: string) => {
    const others = sheets.filter(sheet => sheet.id !== sheetId).map(sheet => sheet.displayName);
    if (nameTaken(displayName, others)) return t('ui.names.sheetTaken', { name: displayName });
    renameSheet(sheetId, displayName);
    return null;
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
    handleSheetMove: moveSheet,
    handleAddSheet,
    confirmClose,
    handleRemoveSheet: removeSheet,
    handleSheetRename,
    handleNewSheetPopupClose,
  };
}
