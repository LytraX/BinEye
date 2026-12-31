/**
 * A node sheet's Export menu, in its view bar: SVG, PNG and the PNG's scale (choosing it keeps the
 * menu open). The tool exports and keeps the scale; the menu shows it at work, and says in the
 * snackbar what failed or that the PNG was made at a smaller scale. A tool whose bar can be too
 * narrow for the word shows the button's icon in its place, in its own styles.
 */
import { useState } from 'react';
import {
  Dropdown,
  ListDivider,
  ListItem,
  Menu,
  MenuButton,
  MenuItem,
  Radio,
  RadioGroup,
  Typography,
} from '@mui/joy';
import { LuChevronDown as MenuIcon, LuImageDown as ExportIcon } from 'react-icons/lu';
import { useTranslation } from '@i18n';
import { showSnack } from '@shared/ui/snack';
import type { ExportFormat, SavedSheetExport } from '../export/export-sheet';
import { PNG_SCALES } from '../export/png-scales';
import { reducedPngScale } from '../export/rasterize';

export interface ExportMenuProps {
  /** Nothing to export: the sheet has no nodes */
  disabled: boolean;
  pngScale: number;
  onPngScaleChange: (scale: number) => void;
  onExport: (format: ExportFormat, scale: number) => Promise<SavedSheetExport>;
}

export function ExportMenu({ disabled, pngScale, onPngScaleChange, onExport }: ExportMenuProps) {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);

  const handleExport = (format: ExportFormat) => async () => {
    setExporting(true);
    try {
      const { scale, status } = await onExport(format, pngScale);
      const reduced = reducedPngScale(scale, pngScale);
      if (status === 'saved' && reduced !== null) {
        showSnack(t('ui.sheetExport.pngScaleReduced', { scale: reduced }), { variant: 'info' });
      }
    } catch (error) {
      console.error('Sheet export failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      showSnack(t('ui.sheetExport.failed', { message }), { variant: 'error' });
    } finally {
      setExporting(false);
    }
  };

  return (
    <Dropdown>
      <MenuButton
        size="sm"
        variant="outlined"
        color="primary"
        // An explicit `disabled` overrides the one `loading` implies
        disabled={disabled || exporting}
        loading={exporting}
        loadingPosition="end"
        endDecorator={<MenuIcon />}
        aria-label={t('ui.sheetExport.export')}
        data-sheet-export={exporting ? 'busy' : 'ready'}
      >
        <span data-sheet-export-word>{t('ui.sheetExport.export')}</span>
        {/* Its room is the spinner's while the sheet exports */}
        {!exporting && (
          <ExportIcon
            data-sheet-export-icon
            style={{ display: 'var(--sheet-export-icon, none)' }}
          />
        )}
      </MenuButton>
      <Menu size="sm" placement="bottom-start">
        <MenuItem onClick={handleExport('svg')}>{t('ui.sheetExport.asSvg')}</MenuItem>
        <MenuItem onClick={handleExport('png')}>{t('ui.sheetExport.asPng')}</MenuItem>
        <ListDivider />
        <ListItem sx={{ flexDirection: 'column', alignItems: 'flex-start', gap: 0.5 }}>
          <Typography level="body-xs">{t('ui.sheetExport.pngScale')}</Typography>
          <RadioGroup
            size="sm"
            orientation="horizontal"
            value={String(pngScale)}
            onChange={e => onPngScaleChange(Number(e.target.value))}
          >
            {PNG_SCALES.map(scale => (
              <Radio
                key={scale}
                value={String(scale)}
                label={t('ui.sheetExport.pngScaleOption', { scale })}
              />
            ))}
          </RadioGroup>
        </ListItem>
      </Menu>
    </Dropdown>
  );
}
