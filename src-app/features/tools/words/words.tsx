import { memo, useEffect, useState } from 'react';
import { Tabs, TabList, Tab, Box, tabClasses, List, ListItemButton, ListItem } from '@mui/joy';
import { LuPlus as AddIcon, LuX as CloseIcon } from 'react-icons/lu';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { ToolSurface } from '@ui/tool-surface';
import { MainToolbar } from '@/words/features/main-toolbar';
import { Welcome } from '@/words/features/welcome';
import { Sheet } from '@/words/features/sheet';
import { useWordsHandler } from './use-words-handler';
import styles from './words.module.css';

function WordsComponent() {
  const {
    sheetRef,
    tabsRef,
    sheetsArray,
    activeIndex,
    documentFile,
    hasSheets,
    handleTabChange,
    handleAddSheet,
    handleRemoveSheet,
    handleSheetRename,
  } = useWordsHandler();
  const [isFirstRender, setIsFirstRender] = useState(true);

  useEffect(() => {
    if (isFirstRender) {
      requestAnimationFrame(() => {
        setIsFirstRender(false);
      });
    }
  }, [isFirstRender]);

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
              justifyContent: 'space-between',
              p: 0.5,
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
              {sheetsArray.map(([sheetId, sheet], index) => (
                <Tab
                  key={sheetId}
                  disableIndicator
                  value={index}
                  onDoubleClick={handleSheetRename(sheetId, sheet.displayName)}
                  sx={{
                    '--ListItem-paddingLeft': '0.7rem',
                    '--ListItem-paddingRight': '0.5rem',
                    '--variant-plainActiveBg': '#2d0e5d',
                    '--border-color': index === activeIndex ? '#27005f' : '#00000021',
                    display: 'flex',
                    alignItems: 'center',
                    borderRadius: 6,
                    border: '2px solid var(--border-color)',
                    backgroundColor: index === activeIndex ? '#2d0e5d' : '#1c1f25',
                    opacity: index === activeIndex ? 0.8 : 0.7,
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
                  <Box
                    component="span"
                    className="close-button"
                    onClick={handleRemoveSheet(sheetId)}
                    sx={{
                      opacity: index === activeIndex ? 1 : 0,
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
                </Tab>
              ))}
            </TabList>
            <Box />
            <List sx={{ flexGrow: 'unset', '--ListDivider-gap': '0px' }}>
              <ListItem>
                <ListItemButton sx={{ borderRadius: 6 }} onClick={handleAddSheet}>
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
              <Sheet ref={sheetRef} sheetId={sheetsArray[activeIndex][0]} />
            </Box>
          </Box>
        )}
      </Tabs>
    </ToolSurface>
  );
}

export const Words = memo(WordsComponent);
