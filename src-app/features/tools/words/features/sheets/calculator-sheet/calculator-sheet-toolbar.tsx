import { useState } from 'react';
import {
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
import { LuChevronDown as MenuIcon } from 'react-icons/lu';
import { useTranslation } from '@i18n';
import {
  PNG_SCALES,
  setCalculatorSetting,
  useExportPngScale,
  useWordsSettingsStore,
} from '@/words/stores/words-settings';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { ViewBar } from '@features/node-canvas/ui/view-bar';
import { ViewControls, ZoomChip } from '@features/node-canvas/ui/view-controls';
import { saveCalculatorSheetExport } from '@/words/features/calculator/export/export-sheet';
import { reducedPngScale } from '@features/node-canvas/export/rasterize';
import { showSnack } from '@shared/ui/snack';
import { CalculatorPortLegend } from './calculator-port-legend';
import { CalculatorSidebarToggles } from './calculator-sidebar';

export function CalculatorSheetToolbar() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  // Persisted zoom (updates once a pan/zoom gesture settles)
  const sheetId = useCalculatorStore(state => state.sheetId);
  const zoom = useDocumentStore(state => selectCalculatorSheet(state, sheetId)?.zoom ?? 1);
  const hasNodes = useDocumentStore(
    state => (selectCalculatorSheet(state, sheetId)?.nodes.length ?? 0) > 0
  );
  const dragLock = useWordsSettingsStore(state => state.sheets.calculator.dragLock);
  const pngScale = useExportPngScale();
  const [exporting, setExporting] = useState(false);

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

  // SVG, PNG, PNG scale (choosing the scale keeps the menu open)
  const exportMenu = (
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
        <MenuItem onClick={handleExport('svg')}>{t('tools.words.calculator.exportAsSvg')}</MenuItem>
        <MenuItem onClick={handleExport('png')}>{t('tools.words.calculator.exportAsPng')}</MenuItem>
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
  );

  return (
    <ViewBar>
      {/* The sheet's view controls (node-canvas/ui), Drag Lock kept in Words' settings */}
      <ViewControls
        start={<CalculatorSidebarToggles />}
        dragLock={dragLock}
        onDragLockChange={on => setCalculatorSetting('dragLock', on)}
        trail={
          <>
            {exportMenu}
            <ZoomChip zoom={zoom} />
            <CalculatorPortLegend />
          </>
        }
      />
    </ViewBar>
  );
}
