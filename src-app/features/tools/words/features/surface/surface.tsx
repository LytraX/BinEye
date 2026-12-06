import { memo } from 'react';
import cc from 'classcat';
import { themeColor } from '@shared/theme/theme';
import { TabStrip } from '@ui/tab-strip';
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
    addNewSheetButtonRef,
    sheets,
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
      <TabStrip
        tabs={sheets.map(sheet => ({
          id: sheet.id,
          title: sheet.displayName,
          color: themeColor(
            sheet.type === 'number'
              ? 'tools.words.sheets.number.accent'
              : 'tools.words.sheets.calculator.accent'
          ),
          data: { 'data-sheet-tab': sheet.id },
          closeData: { 'data-sheet-tab-close': sheet.id },
        }))}
        activeId={activeSheet?.id ?? null}
        onActivate={handleTabChange}
        size="regular"
        surfaceColor={
          activeSheet?.type === 'number' ? 'var(--joy-palette-background-body)' : undefined
        }
        shown={Boolean(documentFile)}
        label="Sheets"
        closeLabel="Close sheet"
        closable={sheets.length > 1 || canRemoveLastSheet}
        onClose={handleRemoveSheet}
        onRename={handleSheetRename}
        emptyTitleError="Sheet name cannot be empty."
        add={{
          onClick: handleAddSheet,
          ref: addNewSheetButtonRef,
          label: 'Add sheet',
          data: { 'data-sheet-tab-add': '' },
        }}
      />
      <div className={styles.content}>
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
      </div>
      <NewSheetSelectionPopup
        anchorEl={addNewSheetButtonRef.current}
        open={showingNewSheetPopup}
        onClose={handleNewSheetPopupClose}
      />
    </ToolSurface>
  );
}

export const Surface = memo(SurfaceComponent);
