import { useRef, useMemo } from 'react';
import { Button, Box, Chip, ButtonGroup, ToggleButtonGroup } from '@mui/joy';
import { SxProps } from '@mui/joy/styles/types';
import { useDraggable } from '@dnd-kit/core';
import Color from 'color';
import { useTranslation } from '@i18n';
import { setCalculatorSetting, useWordsSettings } from '@/words/stores/words-settings';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { useCalculatorEngine } from '@/words/features/calculator/engine/engine-context';
import {
  DEFAULT_PNG_SCALE,
  saveCalculatorSheetExport,
} from '@/words/features/calculator/export/export-sheet';
import { nodeAccentColor } from '@/words/features/calculator/node-types/registry';
import { PaletteButton, paletteButtonBars } from '@/words/features/calculator/node-types/palette';
import type { NodeColorToken } from '@/words/features/calculator/node-types/types';
import { FileSystemAdapter } from '@utils/filesystem';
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
  const engine = useCalculatorEngine();
  // Persisted zoom (updates once a pan/zoom gesture settles)
  const sheetId = useCalculatorStore(state => state.sheetId);
  const zoom = useDocumentStore(state => selectCalculatorSheet(state, sheetId)?.zoom ?? 1);
  const hasNodes = useDocumentStore(
    state => (selectCalculatorSheet(state, sheetId)?.nodes.length ?? 0) > 0
  );
  const addNode = useCalculatorStore(state => state.addNode);
  const showPaletteMenu = useCalculatorStore(state => state.showPaletteMenu);
  const wordsSettings = useWordsSettings();
  const options = useMemo(() => {
    const opts: string[] = [];

    if (wordsSettings.sheets.calculator.dragLock) {
      opts.push('drag-lock');
    }

    return opts;
  }, [wordsSettings.sheets.calculator.dragLock]);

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

  const handleViewControlsAction = (_event: React.MouseEvent<HTMLElement>, value: string[]) => {
    if (value.includes('action:center-fit')) {
      engine.fitToContent();
      return;
    }

    if (value.includes('action:reset-zoom')) {
      engine.resetViewport();
      return;
    }

    setCalculatorSetting('dragLock', value.includes('drag-lock'));
  };

  const handleExport = (format: 'svg' | 'png') => async () => {
    try {
      const { scale } = await saveCalculatorSheetExport(engine, format, DEFAULT_PNG_SCALE);
      // The PNG didn't fit the size limits at the chosen scale: say which scale it has
      if (scale !== null && scale < DEFAULT_PNG_SCALE) {
        showSnack(t('tools.words.calculator.pngScaleReduced', { scale }), { variant: 'info' });
      }
    } catch (error) {
      if (FileSystemAdapter.isDialogAbortError(error)) {
        return;
      }
      console.error('Calculator sheet export failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      showSnack(t('tools.words.calculator.exportFailed', { message }), {
        variant: 'error',
      });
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

      {/* View Controls Group */}
      <ToggleButtonGroup
        size="sm"
        variant="outlined"
        color="primary"
        value={options}
        onChange={handleViewControlsAction}
      >
        <Button value="action:reset-zoom">{t('tools.words.calculator.resetZoom')}</Button>
        <Button value="action:center-fit">{t('tools.words.calculator.centerFit')}</Button>
        <Button value="drag-lock">{t('tools.words.calculator.dragLock')}</Button>
      </ToggleButtonGroup>

      {/* Export */}
      <ButtonGroup size="sm" variant="outlined" spacing={0.5}>
        <Button onClick={handleExport('svg')} disabled={!hasNodes}>
          {t('tools.words.calculator.exportSvg')}
        </Button>
        <Button onClick={handleExport('png')} disabled={!hasNodes}>
          {t('tools.words.calculator.exportPng')}
        </Button>
      </ButtonGroup>

      {/* Zoom indicator */}
      <Chip size="sm" variant="outlined" color="neutral">
        {Math.round(zoom * 100)}%
      </Chip>
    </Box>
  );
}
