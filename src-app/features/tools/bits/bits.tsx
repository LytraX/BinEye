import { Tabs, TabList, Tab, IconButton, Box, tabClasses } from '@mui/joy';
import { LuPlus as AddIcon, LuX as CloseIcon } from 'react-icons/lu';
import { BitInt } from '@data-access/bitint';
import { SignMap } from '@data-access/signmap';
import { BitsSheet } from '@data-access/bitssheet';
import { ToolSurface } from '@ui/tool-surface';
import { BitsStoreProvider } from '@/bits/stores/bits-store';
import { Sheet } from '@/bits/features/sheet';
import { useSheetsStore } from './stores/sheets-store';
import styles from './bits.module.css';

export function Bits() {
  const sheets = useSheetsStore(state => state.sheets);
  const activeSheetKey = useSheetsStore(state => state.activeSheetKey);
  const addSheet = useSheetsStore(state => state.addSheet);
  const removeSheet = useSheetsStore(state => state.removeSheet);
  const setActiveSheet = useSheetsStore(state => state.setActiveSheet);
  const sheetsArray = Array.from(sheets.entries());
  const activeIndex = activeSheetKey ? sheetsArray.findIndex(([key]) => key === activeSheetKey) : 0;

  const handleTabChange = (_event: React.SyntheticEvent | null, value: string | number | null) => {
    if (typeof value === 'number') {
      const selectedKey = sheetsArray[value]?.[0] || null;
      setActiveSheet(selectedKey);
    }
  };

  const handleAddSheet = () => {
    addSheet();
  };

  const handleRemoveSheet = (sheetId: string) => (event: React.MouseEvent) => {
    event.stopPropagation();
    removeSheet(sheetId);
  };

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
          }}
        >
          <TabList
            disableUnderline
            sx={{
              [`& .${tabClasses.root}`]: {
                fontSize: 'sm',
              },
            }}
          >
            {sheetsArray.map(([sheetId], index) => (
              <Tab
                key={sheetId}
                disableIndicator
                value={index}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                  '&:hover .close-button': {
                    opacity: 1,
                  },
                }}
              >
                <span>Sheet {index + 1}</span>
                {sheets.size > 1 && (
                  <Box
                    component="span"
                    className="close-button"
                    onClick={handleRemoveSheet(sheetId)}
                    sx={{
                      opacity: 0,
                      transition: 'opacity 0.2s',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 16,
                      height: 16,
                      borderRadius: '50%',
                      '&:hover': {
                        color: 'danger.solidColor',
                      },
                    }}
                  >
                    <CloseIcon />
                  </Box>
                )}
              </Tab>
            ))}
          </TabList>
          <Box sx={{ display: 'flex', alignItems: 'center', mr: 1 }}>
            <IconButton
              size="sm"
              variant="plain"
              color="primary"
              onClick={handleAddSheet}
              sx={{
                minWidth: 24,
                minHeight: 24,
                '&:hover': {
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                },
              }}
            >
              <AddIcon />
            </IconButton>
          </Box>
        </Box>

        <Box sx={{ position: 'relative', height: '100%', overflow: 'hidden' }}>
          {sheetsArray.map(([sheetId, sheet], index) => (
            <Box
              key={sheetId}
              sx={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                visibility: index === activeIndex ? 'visible' : 'hidden',
                p: 1,
                overflowX: 'hidden',
                overflowY: 'auto',
                backgroundColor: 'transparent',
              }}
            >
              <SheetWithStore sheetId={sheetId} sheet={sheet} />
            </Box>
          ))}
        </Box>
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
      }}
    >
      <Sheet sheetId={sheetId} />
    </BitsStoreProvider>
  );
}
