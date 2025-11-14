import { memo } from 'react';
import { Tabs, TabList, Tab, Box, tabClasses, List, ListItemButton, ListItem } from '@mui/joy';
import { LuPlus as AddIcon, LuX as CloseIcon } from 'react-icons/lu';
import { match } from 'ts-pattern';
import Color from 'color';
import { themeColor } from '@shared/theme/theme';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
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
    bitsSheetRef,
    calculatorSheetRef,
    tabsRef,
    addNewSheetButtonRef,
    sheetsArray,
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
    <ToolSurface className={styles.bitsVars}>
      {documentFile && <MainToolbar />}
      <Tabs
        value={activeIndex}
        onChange={handleTabChange}
        sx={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'transparent',
        }}
      >
        <Box
          sx={{
            position: 'relative',
            backgroundColor: '#21252b',
            paddingBottom: documentFile ? 0 : '1px',
          }}
        >
          <Box
            sx={{
              display: documentFile ? 'flex' : 'none',
              // justifyContent: 'space-between',
              px: 0.5,
              py: 0.6,
            }}
          >
            <TabList
              ref={tabsRef}
              disableUnderline
              sx={{
                gap: 0.5,
                overflowX: 'hidden',
                flexWrap: 'nowrap',
                [`& .${tabClasses.root}`]: {
                  fontSize: 'sm',
                },
              }}
            >
              {sheetsArray.map(([sheetId, sheet], index) => {
                const isActive = index === activeIndex;
                const color = match([sheet.type, isActive])
                  .with(['number', true], () => themeColor('tools.words.sheets.number.accent'))
                  .with(['calculator', true], () =>
                    themeColor('tools.words.sheets.calculator.accent')
                  )
                  .otherwise(() => themeColor('tools.words.sheets.plain.accent'));

                return (
                  <Tab
                    key={sheetId}
                    disableIndicator
                    value={index}
                    onDoubleClick={handleSheetRename(sheetId, sheet.displayName)}
                    sx={{
                      '--ListItem-paddingLeft': '0.7rem',
                      '--ListItem-paddingRight': '0.5rem',
                      '--variant-plainActiveBg': color,
                      '--border-color': Color(color).darken(0.2).hex(),
                      display: 'flex',
                      alignItems: 'center',
                      borderRadius: 6,
                      border: '2px solid var(--border-color)',
                      backgroundColor: color,
                      opacity: isActive ? 0.8 : 0.7,
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                      '&:hover': {
                        opacity: 1,
                      },
                      gap: 1,
                      '&:hover .close-button': {
                        opacity: 1,
                      },
                    }}
                  >
                    <span style={{ pointerEvents: 'none' }}>{sheet.displayName}</span>
                    {(sheetsArray.length > 1 || canRemoveLastSheet) && (
                      <Box
                        component="span"
                        className="close-button"
                        onClick={handleRemoveSheet(sheetId)}
                        sx={{
                          opacity: isActive ? 1 : 0,
                          transition: 'opacity 0.2s',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 20,
                          height: 20,
                          fontSize: 16,
                          borderRadius: 3,
                          '&:hover': {
                            backgroundColor: '#0000004b',
                            color: 'danger.solidColor',
                          },
                        }}
                      >
                        <CloseIcon />
                      </Box>
                    )}
                  </Tab>
                );
              })}
            </TabList>
            <Box />
            <List sx={{ flexGrow: 'unset', '--ListDivider-gap': '0px', ml: 0.5 }}>
              <ListItem>
                <ListItemButton
                  ref={addNewSheetButtonRef}
                  sx={{ borderRadius: 6 }}
                  onClick={handleAddSheet}
                >
                  <AddIcon />
                </ListItemButton>
              </ListItem>
            </List>
          </Box>
          <FlexyScrollbar
            contentRef={tabsRef}
            orientation="horizontal"
            size={6}
            visibleOnHover={true}
          />
        </Box>
        {!hasSheets && <Welcome />}
        {!isFirstRender && hasSheets && (
          <Box sx={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
            <Box
              sx={{
                display: 'flex',
                overflow: 'hidden',
                position: 'absolute',
                backgroundColor: 'transparent',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
              }}
            >
              {activeSheet?.isNumberSheet() && (
                <BitsSheet ref={bitsSheetRef} sheetId={activeSheet.id} />
              )}
              {activeSheet?.isCalculatorSheet() && (
                <CalculatorSheet ref={calculatorSheetRef} sheetId={activeSheet.id} />
              )}
            </Box>
          </Box>
        )}
      </Tabs>
      <NewSheetSelectionPopup
        anchorEl={addNewSheetButtonRef.current}
        open={showingNewSheetPopup}
        onClose={handleNewSheetPopupClose}
      />
    </ToolSurface>
  );
}

export const Surface = memo(SurfaceComponent);
