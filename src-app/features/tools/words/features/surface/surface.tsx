import { memo } from 'react';
import cc from 'classcat';
import { themeColor } from '@shared/theme/theme';
import { SheetTabs, tabColor } from '@ui/sheet-tabs/sheet-tabs';
import { ToolSurface } from '@ui/tool-surface';
import { BitsSheet, CalculatorSheet } from '@/words/features/sheets';
import { MainToolbar } from '@/words/features/main-toolbar';
import { Welcome } from '@/words/features/welcome';
import { NewSheetSelectionPopup } from './new-sheet-selection-popup';
import { useSurfaceHandler } from './use-surface-handler';
import styles from './surface.module.css';

function SurfaceComponent() {
  const {
    isFirstRender,
    calculatorSheetRef,
    tabsRef,
    addNewSheetButtonRef,
    scrollbarRef,
    sheets,
    activeIndex,
    activeSheet,
    showingNewSheetPopup,
    canRemoveLastSheet,
    documentFile,
    hasSheets,
    handleTabChange,
    handleAddSheet,
    handleRemoveSheet,
    handleSheetRename,
    handleNewSheetPopupClose,
  } = useSurfaceHandler();

  return (
    <ToolSurface className={styles.root}>
      {documentFile && <MainToolbar />}
      <SheetTabs
        tabs={sheets.map((sheet, index) => ({
          id: sheet.id,
          displayName: sheet.displayName,
          color: tabColor(
            themeColor(
              sheet.type === 'number'
                ? 'tools.words.sheets.number.accent'
                : 'tools.words.sheets.calculator.accent'
            ),
            index === activeIndex
          ),
        }))}
        activeIndex={activeIndex}
        onSelect={handleTabChange}
        shown={Boolean(documentFile)}
        closable={sheets.length > 1 || canRemoveLastSheet}
        onClose={handleRemoveSheet}
        onRename={handleSheetRename}
        onAdd={handleAddSheet}
        tabsRef={tabsRef}
        addButtonRef={addNewSheetButtonRef}
        scrollbarRef={scrollbarRef}
      >
        {!hasSheets && <Welcome />}
        {!isFirstRender && hasSheets && (
          <div className={styles.sheetContainer}>
            <div
              className={cc([styles.sheet, activeSheet?.type === 'number' && styles.sheetVisible])}
            >
              <BitsSheet />
            </div>
            <div
              className={cc([
                styles.sheet,
                activeSheet?.type === 'calculator' && styles.sheetVisible,
              ])}
            >
              <CalculatorSheet ref={calculatorSheetRef} />
            </div>
          </div>
        )}
      </SheetTabs>
      <NewSheetSelectionPopup
        anchorEl={addNewSheetButtonRef.current}
        open={showingNewSheetPopup}
        onClose={handleNewSheetPopupClose}
        scrollbarRef={scrollbarRef}
      />
    </ToolSurface>
  );
}

export const Surface = memo(SurfaceComponent);
