import { useRef, useState } from 'react';
import {
  Button,
  Box,
  ButtonGroup,
  Dropdown,
  MenuButton,
  Menu,
  MenuItem,
  ListDivider,
  ListItem,
  Typography,
  RadioGroup,
  Radio,
} from '@mui/joy';
import { SxProps } from '@mui/joy/styles/types';
import { useDraggable } from '@dnd-kit/core';
import Color from 'color';
import { LuChevronDown as MenuIcon } from 'react-icons/lu';
import { useTranslation } from '@i18n';
import {
  PNG_SCALES,
  setCalculatorSetting,
  useExportPngScale,
  useWordsSettings,
} from '@/words/stores/words-settings';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { ViewControls, ZoomChip } from '@features/node-canvas/ui/view-controls';
import { saveCalculatorSheetExport } from '@/words/features/calculator/export/export-sheet';
import { reducedPngScale } from '@features/node-canvas/export/rasterize';
import { nodeAccentColor } from '@/words/features/calculator/node-types/registry';
import { PaletteButton, paletteButtonBars } from '@/words/features/calculator/node-types/palette';
import type { NodeColorToken } from '@/words/features/calculator/node-types/types';
import { showSnack } from '@shared/ui/snack';
import { getOptimalNodePosition } from './utils';

const BUTTON_TEXT_COLOR = '#ccc';
const BUTTON_BG_ALPHA = 0.05;
const BUTTON_BORDER_ALPHA = 0.3;

/** A node button's background and border, from its colour */
function buttonColors(token: NodeColorToken) {
  const accent = nodeAccentColor(token);
  return {
    backgroundColor: Color(accent).alpha(BUTTON_BG_ALPHA).string(),
    borderColor: Color(accent).alpha(BUTTON_BORDER_ALPHA).string(),
  };
}

interface DraggableButtonProps {
  /** The palette button it is (drag-drop reads it) */
  buttonId: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
  backgroundColor: string;
  textColor: string;
  borderColor: string;
  sx?: SxProps;
}

function DraggableButton({
  buttonId,
  onClick,
  children,
  backgroundColor,
  textColor,
  borderColor,
  sx,
}: DraggableButtonProps) {
  const dragId = useRef(`drag-${buttonId}-${Math.random()}`).current;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragId,
    data: { buttonId },
  });

  return (
    <Button
      ref={setNodeRef}
      size="sm"
      onClick={onClick}
      sx={{
        backgroundColor,
        color: textColor,
        '&:hover': { backgroundColor, opacity: 0.8 },
        cursor: isDragging ? 'grabbing' : 'grab',
        opacity: isDragging ? 0.3 : 1,
        touchAction: 'none',
        userSelect: 'none',
        borderColor: `${borderColor} !important`,
        ...sx,
      }}
      {...listeners}
      {...attributes}
    >
      {children}
    </Button>
  );
}

export function CalculatorSheetToolbar() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  // Persisted zoom (updates once a pan/zoom gesture settles)
  const sheetId = useCalculatorStore(state => state.sheetId);
  const zoom = useDocumentStore(state => selectCalculatorSheet(state, sheetId)?.zoom ?? 1);
  const hasNodes = useDocumentStore(
    state => (selectCalculatorSheet(state, sheetId)?.nodes.length ?? 0) > 0
  );
  const addNode = useCalculatorStore(state => state.addNode);
  const showPaletteMenu = useCalculatorStore(state => state.showPaletteMenu);
  const wordsSettings = useWordsSettings();
  const pngScale = useExportPngScale();
  const [exporting, setExporting] = useState(false);

  // A button creates its node, or opens its menu (a group's entries, or the number sheets)
  const handlePaletteButton =
    (button: PaletteButton) => (e: React.MouseEvent<HTMLButtonElement>) => {
      if (button.type === 'menu' || button.entry.numberSheet) {
        showPaletteMenu(button.id, e.currentTarget);
        return;
      }

      const { entry } = button;
      const position = getOptimalNodePosition(
        engine,
        getCalculatorNodes(),
        entry.minSize.width,
        entry.minSize.height
      );
      if (!position) return;
      addNode(entry.create(position, null));
    };

  const handleExport = (format: 'svg' | 'png') => async () => {
    setExporting(true);
    try {
      const { scale, status } = await saveCalculatorSheetExport(engine, format, pngScale);
      // The PNG didn't fit the size limits at the chosen scale: say which scale it has
      const reduced = reducedPngScale(scale, pngScale);
      if (status === 'saved' && reduced !== null) {
        showSnack(t('tools.words.calculator.pngScaleReduced', { scale: reduced }), {
          variant: 'info',
        });
      }
    } catch (error) {
      console.error('Calculator sheet export failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      showSnack(t('tools.words.calculator.exportFailed', { message }), {
        variant: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'center',
        padding: 1,
        backgroundColor: 'background.level1',
        borderBottom: '1px solid',
        borderColor: 'divider',
        flexWrap: 'wrap',
      }}
    >
      {/* Node buttons (node-types palette): nodes, then operations */}
      {paletteButtonBars().map((buttons, bar) => (
        <ButtonGroup key={bar} size="sm" variant="outlined" spacing={0.5}>
          {buttons.map(button => (
            <DraggableButton
              key={button.id}
              buttonId={button.id}
              onClick={handlePaletteButton(button)}
              textColor={BUTTON_TEXT_COLOR}
              {...buttonColors(button.colorToken)}
            >
              {t(button.labelKey)}
            </DraggableButton>
          ))}
        </ButtonGroup>
      ))}

      {/* The sheet's view controls (node-canvas/ui), Drag Lock kept in Words' settings */}
      <ViewControls
        dragLock={wordsSettings.sheets.calculator.dragLock}
        onDragLockChange={on => setCalculatorSetting('dragLock', on)}
      />

      {/* Export: SVG, PNG, PNG scale (choosing the scale keeps the menu open) */}
      <Dropdown>
        <MenuButton
          size="sm"
          variant="outlined"
          // An explicit `disabled` overrides the one `loading` implies
          disabled={!hasNodes || exporting}
          loading={exporting}
          loadingPosition="end"
          endDecorator={<MenuIcon />}
        >
          {t('tools.words.calculator.export')}
        </MenuButton>
        <Menu size="sm" placement="bottom-start">
          <MenuItem onClick={handleExport('svg')}>
            {t('tools.words.calculator.exportAsSvg')}
          </MenuItem>
          <MenuItem onClick={handleExport('png')}>
            {t('tools.words.calculator.exportAsPng')}
          </MenuItem>
          <ListDivider />
          <ListItem sx={{ flexDirection: 'column', alignItems: 'flex-start', gap: 0.5 }}>
            <Typography level="body-xs">{t('tools.words.calculator.pngScale')}</Typography>
            <RadioGroup
              size="sm"
              orientation="horizontal"
              value={String(pngScale)}
              onChange={e => setCalculatorSetting('exportPngScale', Number(e.target.value))}
            >
              {PNG_SCALES.map(scale => (
                <Radio
                  key={scale}
                  value={String(scale)}
                  label={t('tools.words.calculator.pngScaleOption', { scale })}
                />
              ))}
            </RadioGroup>
          </ListItem>
        </Menu>
      </Dropdown>

      <ZoomChip zoom={zoom} />
    </Box>
  );
}
