import { useEffect, useState } from 'react';
import { Tabs, TabList, Tab, Box, tabClasses, List, ListItemButton, ListItem } from '@mui/joy';
import { LuPlus as AddIcon, LuX as CloseIcon } from 'react-icons/lu';
import { BitInt } from '@data-access/bitint';
import { SignMap } from '@data-access/signmap';
import { BitsSheet } from '@data-access/bitssheet';
import { ToolSurface } from '@ui/tool-surface';
import { BitsStoreProvider } from '@/words/stores/bits-store';
import { Sheet } from '@/words/features/sheet';
import { useWordsHandler } from './use-words-handler';
import { Welcome } from './features/welcome';
import styles from './words.module.css';

export function Bits() {
  const {
    sheetsArray,
    activeIndex,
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
      <Tabs
        value={activeIndex}
        onChange={handleTabChange}
        sx={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: 'transparent',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            backgroundColor: '#21252b',
            p: 0.5,
          }}
        >
          <TabList
            disableUnderline
            sx={{
              gap: 0.5,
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
        {!hasSheets && <Welcome />}
        {!isFirstRender && hasSheets && (
          <Box sx={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
            {sheetsArray.map(([sheetId, sheet], index) => (
              <Box
                key={sheetId}
                sx={{
                  display: 'flex',
                  overflow: 'hidden',
                  position: 'absolute',
                  backgroundColor: 'transparent',
                  visibility: index === activeIndex ? 'visible' : 'hidden',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                }}
              >
                <SheetWithStore sheetId={sheetId} sheet={sheet} />
              </Box>
            ))}
          </Box>
        )}
      </Tabs>
    </ToolSurface>
  );
}

// Separate component to handle individual sheet with its atomic store
interface SheetWithStoreProps {
  sheetId: string;
  sheet: BitsSheet;
}

function SheetWithStore({ sheetId, sheet }: SheetWithStoreProps) {
  return (
    <BitsStoreProvider
      key={sheetId}
      init={{
        sheetId,
        int: new BitInt(sheet.int, sheet.intResolution),
        intResolution: sheet.intResolution,
        focusedBlock: sheet.focusedBlock,
        signMap: new SignMap(sheet.intResolution, sheet.signMap),
        numberDefinitions: sheet.numberDefinitions,
        converters: sheet.converters,
        flagOptions: sheet.flagOptions,
      }}
    >
      <Sheet sheetId={sheetId} />
    </BitsStoreProvider>
  );
}
