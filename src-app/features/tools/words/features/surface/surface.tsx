import { memo } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { TabStrip } from '@ui/tab-strip';
import { ToolSurface } from '@ui/tool-surface';
import { BitsSheet, CalculatorSheet } from '@/words/features/sheets';
import { MainToolbar } from '@/words/features/main-toolbar';
import { Welcome } from '@/words/features/welcome';
import { NewSheetSelectionPopup } from './new-sheet-selection-popup';
import { useSurfaceHandler } from './use-surface-handler';
import { sheetAppearance } from './sheet-appearance';
import styles from './surface.module.css';

function SurfaceComponent() {
  const { t } = useTranslation();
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
    confirmClose,
    handleSheetRename,
    handleNewSheetPopupClose,
  } = useSurfaceHandler();
  const activeNumber = activeSheet?.type === 'number';

  return (
    <ToolSurface className={styles.root}>
      {documentFile && <MainToolbar />}
      <TabStrip
        tabs={sheets.map(sheet => {
          const { Icon, color } = sheetAppearance[sheet.type];
          return {
            id: sheet.id,
            title: sheet.displayName,
            color,
            icon: <Icon />,
            data: { 'data-sheet-tab': sheet.id },
            closeData: { 'data-sheet-tab-close': sheet.id },
          };
        })}
        activeId={activeSheet?.id ?? null}
        onActivate={handleTabChange}
        size="regular"
        surfaceColor={activeNumber ? 'var(--tool-layout-background)' : undefined}
        surfaceTextColor={activeNumber ? 'var(--joy-palette-neutral-100)' : undefined}
        shown={Boolean(documentFile)}
        label={t('ui.sheetTabs.label')}
        closeLabel={t('ui.sheetTabs.close')}
        closable={sheets.length > 1 || canRemoveLastSheet}
        onClose={handleRemoveSheet}
        confirmClose={confirmClose}
        onRename={handleSheetRename}
        emptyTitleError={t('ui.sheetTabs.emptyTitle')}
        add={{
          onClick: handleAddSheet,
          ref: addNewSheetButtonRef,
          label: t('ui.sheetTabs.add'),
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
